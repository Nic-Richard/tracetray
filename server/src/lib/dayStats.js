// Totals saved per day, so the busiest screens add up saved rows instead of reading every visit.
// A day is counted again from the visits themselves, never added to, so a retried batch can't count twice.
const { Session, DayCount, DayStat, SavedRead, BY_TIME } = require("../db/models");
const logger = require("./logger");
const { ENGAGED } = require("./tracking");

const DAY_MS = 24 * 60 * 60 * 1000;
// A visit still open at midnight, or a late batch, can change a day shortly after it ends.
const GRACE_MS = 60 * 60 * 1000;
// Once more after a full day, for anything later than that.
const SETTLE_MS = DAY_MS;
// A count that was slow is reused for a few minutes. Quick ones are redone, so smaller sites stay live.
const SLOW_MS = 500;
const KEEP_MS = 3 * 60 * 1000;
const AT_ONCE = 4;
const REFRESH_MS = 5 * 60 * 1000;
// A saved result older than this isn't shown; the reader waits for a new one.
const OLDEST_MS = DAY_MS;
const SAVE_IF_MS = 2000;

const dayName = ms => new Date(ms).toISOString().slice(0, 10);
const dayStart = day => Date.parse(`${day}T00:00:00Z`);

const running = new Map();
// Bumped when a site's figures are thrown away, so a count already under way can't put old ones back.
const generations = new Map();
const generation = siteKey => `${generations.get(siteKey) || 0}.${generations.get("*") || 0}`;
// Finished days that took a late write, so a count already under way knows it's out of date.
const lateWrites = new Map();

let byTimeReady = false;
// Left to itself the database can pick an index that walks every visit a site has to count one day. Naming the
// right one fails while it's still being built, so it's only named once it's there.
async function byTime() {
    byTimeReady ||= (await Session.collection.listIndexes().toArray().catch(() => [])).some(index => JSON.stringify(index.key) === JSON.stringify(BY_TIME));
    return byTimeReady ? BY_TIME : {};
}

async function countVisits(siteKey, from, to) {
    const interacted = { $or: ["$summary.mouse_moves", "$summary.taps", "$summary.scrolls"].map(field => ({ $gt: [field, 0] })) };
    const rows = await Session.aggregate([
        { $match: { site_key: siteKey, start_time: { $gte: from, $lt: to }, end_time: { $ne: null } } },
        { $group: {
            _id: { page: "$page", mobile: { $eq: ["$device_type", "mobile"] } },
            visits: { $sum: 1 },
            interacted: { $sum: { $cond: [interacted, 1, 0] } },
            engaged: { $sum: { $cond: [ENGAGED, 1, 0] } },
            last_seen: { $max: "$start_time" }
        } }
    ]).allowDiskUse(true).option({ hint: await byTime() });
    return rows.map(({ _id, ...counts }) => ({ page: _id.page ?? null, mobile: _id.mobile, ...counts }));
}

async function countDay(siteKey, day, { kind, count, now }) {
    const started = Date.now(), made = generation(siteKey), from = dayStart(day);
    const late = `${siteKey}|${day}`, lateBefore = lateWrites.get(late);
    const rows = await count(siteKey, from, from + DAY_MS);
    if (made !== generation(siteKey)) return;

    const stamp = `${now}.${Math.random().toString(36).slice(2, 8)}`;
    if (rows.length) {
        await DayStat.insertMany(rows.map(row => ({ ...row, site_key: siteKey, kind, day, stamp, counted_at: now })));
    }
    const countedAt = lateWrites.get(late) === lateBefore ? now : 0;
    await DayCount.updateOne({ site_key: siteKey, kind, day }, { $set: { stamp, counted_at: countedAt, took_ms: Date.now() - started } }, { upsert: true });
    // Rows just replaced stay a minute, for a read that's still adding them up.
    await DayStat.deleteMany({ site_key: siteKey, kind, day, stamp: { $ne: stamp }, counted_at: { $lt: now - 60 * 1000 } });
}

function countOnce(siteKey, day, options) {
    const key = `${siteKey}|${options.kind}|${day}|${generation(siteKey)}`;
    if (!running.has(key)) running.set(key, countDay(siteKey, day, options).finally(() => running.delete(key)));
    return running.get(key);
}

function needsCount(day, saved, now, settle) {
    if (!saved) return true;
    const ended = dayStart(day) + DAY_MS;
    if (settle) return now >= ended + SETTLE_MS && saved.counted_at < ended + SETTLE_MS;
    if (saved.counted_at >= ended + GRACE_MS) return false;
    return !(saved.took_ms >= SLOW_MS && now - saved.counted_at < KEEP_MS);
}

async function visitDays(siteKey, since, now) {
    const filter = { site_key: siteKey, start_time: since === null ? { $ne: null } : { $gte: since } };
    const hint = await byTime();
    const [first, last] = await Promise.all([1, -1].map(order => Session.findOne(filter, { _id: 0, start_time: 1 }).sort({ start_time: order }).hint(hint).lean()));
    if (!first) return [];
    const days = [];
    // Browsers with a wrong clock can date a visit ahead of today, and it still counts.
    for (let at = dayStart(dayName(Number(first.start_time))); at <= Math.max(Number(last.start_time), now); at += DAY_MS) days.push(dayName(at));
    return days;
}

// Makes sure every day from `since` is counted and returns the filter that picks out its current rows.
// With `settle`, only finished days are touched: the ones never counted and the ones due their second look.
// `kind` names the totals and `count` works them out for one day; plain visit totals are the default.
async function readyDays(siteKey, { since = null, until = null, now = Date.now(), settle = false, kind = "visits", count = countVisits } = {}) {
    let days, counted;
    // Starts over if the site's figures were thrown away partway through.
    for (let attempt = 0; attempt < 3; attempt++) {
        const made = generation(siteKey);
        days = await visitDays(siteKey, since, now);
        if (until !== null) days = days.filter(day => dayStart(day) < until);
        if (settle) days = days.filter(day => dayStart(day) + DAY_MS + GRACE_MS <= now);
        const saved = async () => new Map((await DayCount.find({ site_key: siteKey, kind, day: { $in: days } }, { _id: 0, day: 1, stamp: 1, counted_at: 1, took_ms: 1 }).lean()).map(row => [row.day, row]));

        counted = await saved();
        const due = days.filter(day => needsCount(day, counted.get(day), now, settle && counted.has(day)));
        for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(due.slice(i, i + AT_ONCE).map(day => countOnce(siteKey, day, { kind, count, now })));
        if (due.length) counted = await saved();
        if (made === generation(siteKey)) break;
    }
    return { site_key: siteKey, kind, day: { $in: days }, stamp: { $in: [...counted.values()].map(row => row.stamp) } };
}

// Call after writing a visit. Most are from today and cost nothing; one for a finished day gets that day recounted.
async function lateVisit(siteKey, startTime, now = Date.now()) {
    const at = Number(startTime);
    if (!Number.isFinite(at) || dayStart(dayName(at)) + DAY_MS + GRACE_MS > now) return;
    const day = dayName(at), key = `${siteKey}|${day}`;
    lateWrites.set(key, (lateWrites.get(key) || 0) + 1);
    await DayCount.updateMany({ site_key: siteKey, day }, { $set: { counted_at: 0 } });
}

// For a screen too slow to make someone wait on: answers with the last result and works out a new one behind it.
// Quick results are worked out every time, so smaller sites stay live.
async function savedRead(siteKey, name, load, { now = Date.now(), slowMs = SAVE_IF_MS } = {}) {
    const refresh = () => {
        const made = generation(siteKey), key = `${siteKey}|${name}|${made}`;
        if (!running.has(key)) {
            running.set(key, (async () => {
                const started = Date.now();
                const value = await load();
                const took = Date.now() - started;
                if (made === generation(siteKey)) await SavedRead.updateOne({ site_key: siteKey, name }, { $set: { value, saved_at: now, took_ms: took } }, { upsert: true });
                return value;
            })().finally(() => running.delete(key)));
        }
        return running.get(key);
    };
    const saved = await SavedRead.findOne({ site_key: siteKey, name }).lean();
    if (!saved || saved.took_ms < slowMs || now - saved.saved_at >= OLDEST_MS) return refresh();
    if (now - saved.saved_at >= REFRESH_MS) refresh().catch(err => logger.error(`background read error for ${siteKey}:`, err));
    return saved.value;
}

// Call after visits are deleted or moved to another page. With `through`, every site loses its days up to that one.
async function forgetDays(siteKey, { through = null, kind = null } = {}) {
    generations.set(siteKey || "*", (generations.get(siteKey || "*") || 0) + 1);
    const filter = { ...(siteKey ? { site_key: siteKey } : {}), ...(kind ? { kind } : {}), ...(through ? { day: { $lte: through } } : {}) };
    // Saved screens have no days of their own, so any wider clear-out drops them all.
    await Promise.all([DayCount.deleteMany(filter), DayStat.deleteMany(filter), ...(kind ? [] : [SavedRead.deleteMany(siteKey ? { site_key: siteKey } : {})])]);
}

module.exports = { byTime, readyDays, savedRead, forgetDays, lateVisit, dayName };
