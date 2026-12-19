const { Account, Session, PageDay } = require("../db/models");
const { groupPage, isGroup } = require("./pageGroups");
const logger = require("./logger");
const { forgetDays } = require("./dayStats");

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 1000;

function dayOf(startTime) {
    const ms = Number(startTime);
    return new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now()).toISOString().slice(0, 10);
}

function countSession({ siteKey, page, path, startTime, deviceType, clicks = 0, newSession }) {
    if (!page || !path) return null;
    const inc = { clicks };
    if (newSession) {
        inc.sessions = 1;
        inc[deviceType === "mobile" ? "mobile" : "desktop"] = 1;
    }
    if (!inc.sessions && !inc.clicks) return null;
    return PageDay.updateOne(
        { site_key: siteKey, page, path: path.slice(0, 2000), day: dayOf(startTime) },
        { $inc: inc },
        { upsert: true }
    );
}

// Counts owed to the daily rows stay on the visit until they're written, so a retried batch can finish the job.
// Claiming them first means two deliveries of one batch can't both count them.
async function countPending(siteKey, sessionId) {
    const visit = await Session.findOneAndUpdate(
        { site_key: siteKey, session_id: sessionId, $or: [{ uncounted: true }, { uncounted_clicks: { $gt: 0 } }] },
        { $unset: { uncounted: 1, uncounted_clicks: 1 } },
        { projection: { _id: 0, page: 1, page_path: 1, start_time: 1, device_type: 1, uncounted: 1, uncounted_clicks: 1 } }
    ).lean();
    if (!visit) return;
    const clicks = visit.uncounted_clicks || 0;
    try {
        await countSession({ siteKey, page: visit.page, path: visit.page_path, startTime: visit.start_time, deviceType: visit.device_type, clicks, newSession: !!visit.uncounted });
    } catch (err) {
        await Session.updateOne(
            { site_key: siteKey, session_id: sessionId },
            { ...(visit.uncounted ? { $set: { uncounted: true } } : {}), ...(clicks ? { $inc: { uncounted_clicks: clicks } } : {}) }
        );
        throw err;
    }
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function pageMembers(siteKey, page, { q = "", sort = "sessions", offset = 0, limit = 25, days = null, from = null, to = null } = {}) {
    const match = { site_key: siteKey, page };
    if (from && to) match.day = { $gte: from, $lte: to };
    else if (days) match.day = { $gte: new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10) };
    const search = q ? [{ $match: { _id: { $regex: escapeRegex(q.slice(0, 200)), $options: "i" } } }] : [];
    const sortField = { sessions: "sessions", clicks: "clicks", recent: "last_day" }[sort] || "sessions";
    const [result] = await PageDay.aggregate([
        { $match: match },
        { $group: {
            _id: "$path",
            sessions: { $sum: "$sessions" },
            desktop:  { $sum: "$desktop" },
            mobile:   { $sum: "$mobile" },
            clicks:   { $sum: "$clicks" },
            last_day: { $max: "$day" }
        } },
        ...search,
        { $facet: {
            total: [{ $count: "n" }],
            rows:  [{ $sort: { [sortField]: -1, _id: 1 } }, { $skip: offset }, { $limit: limit }]
        } }
    ]).allowDiskUse(true);
    return {
        total: result?.total[0]?.n || 0,
        rows: (result?.rows || []).map(r => ({ path: r._id, sessions: r.sessions, desktop: r.desktop, mobile: r.mobile, clicks: r.clicks, last_day: r.last_day }))
    };
}

async function groupSizes(siteKey, sinceDay = null) {
    const rows = await PageDay.aggregate([
        { $match: { site_key: siteKey, ...(sinceDay ? { day: { $gte: sinceDay } } : {}) } },
        { $group: { _id: { page: "$page", path: "$path" } } },
        { $group: { _id: "$_id.page", paths: { $sum: 1 } } }
    ]).allowDiskUse(true);
    return Object.fromEntries(rows.filter(r => isGroup(r._id)).map(r => [r._id, r.paths]));
}

async function knownPaths(siteKey, limit = 50000) {
    const rows = await PageDay.aggregate([
        { $match: { site_key: siteKey } },
        { $group: { _id: "$path" } },
        { $limit: limit }
    ]).allowDiskUse(true);
    return rows.map(r => r._id);
}

const COUNTS = ["sessions", "desktop", "mobile", "clicks"];

function regrouped(page, path, rules) {
    try { return groupPage(new URL(page).origin + path, rules).page; } catch { return page; }
}

// Adds one row's counts to the row already under its new name, then removes it. The target remembers which rows
// it has taken in, so running this again after an interruption adds nothing twice.
async function foldRow(row, page) {
    const target = { site_key: row.site_key, page, path: row.path, day: row.day };
    const inc = {};
    for (const field of COUNTS) inc[field] = row[field] || 0;
    for (const [goal, n] of Object.entries(row.goals || {})) inc[`goals.${goal}`] = n;
    await PageDay.updateOne({ ...target, folded: { $ne: row._id } }, { $inc: inc, $addToSet: { folded: row._id } });
    await PageDay.deleteOne({ _id: row._id });
    await PageDay.updateOne(target, { $pull: { folded: row._id } });
}

// Renames daily rows to their group under `rules`. A row's path never changes, so nothing is rebuilt or lost.
async function regroupDays(siteKey, rules) {
    for await (const row of PageDay.find({ site_key: siteKey }).lean().cursor()) {
        const page = regrouped(row.page, row.path, rules);
        if (page === row.page) continue;
        try {
            await PageDay.updateOne({ _id: row._id }, { $set: { page } });
        } catch (err) {
            if (err?.code !== 11000) throw err;
            await foldRow(row, page);
        }
    }
}

async function regroupSessions(siteKey, rules, filter = {}) {
    let changed = 0;
    let ops = [];
    const cursor = Session.find({ site_key: siteKey, ...filter }, { page: 1, page_path: 1 }).lean().cursor();
    for await (const s of cursor) {
        if (!s.page) continue;
        let grouped;
        try { grouped = groupPage(s.page_path ? new URL(s.page).origin + s.page_path : s.page, rules); } catch { continue; }
        if (grouped.page === s.page && grouped.path === s.page_path) continue;
        ops.push({ updateOne: { filter: { _id: s._id }, update: { $set: { page: grouped.page, page_path: grouped.path } } } });
        if (ops.length >= BATCH) { changed += (await Session.bulkWrite(ops, { ordered: false })).modifiedCount; ops = []; }
    }
    if (ops.length) changed += (await Session.bulkWrite(ops, { ordered: false })).modifiedCount;
    return changed;
}

// Re-files a site's stored visits and daily counts under its current rules.
async function regroupSite(siteKey, rules) {
    const started = Date.now();
    let changed = await regroupSessions(siteKey, rules);
    // Visits collected while the first pass ran may have been filed under the old rules behind it.
    changed += await regroupSessions(siteKey, rules, { updated_at: { $gte: started - 60 * 1000 } });
    await regroupDays(siteKey, rules);
    await forgetDays(siteKey);
    logger.info(`regrouped ${siteKey}: ${changed} sessions moved in ${Math.round((Date.now() - started) / 1000)}s`);
    return changed;
}

// Regroups a site and then recounts its daily rows from the stored visits, for data loaded without them.
async function rebuildSite(siteKey, rules) {
    const changed = await regroupSite(siteKey, rules);
    // Visits are deleted after SESSION_RETENTION_DAYS, partway through a day, so daily counts up to and
    // including the oldest stored visit's day are kept as they are.
    const oldest = await Session.findOne({ site_key: siteKey, start_time: { $ne: null } }, { start_time: 1 }).sort({ start_time: 1 }).lean();
    if (!oldest) return changed;
    const firstDay = dayOf(Number(oldest.start_time) + DAY_MS);
    const stamp = Date.now();
    await Session.updateMany({ site_key: siteKey }, { $unset: { uncounted: 1, uncounted_clicks: 1 } });
    await Session.aggregate([
        { $match: { site_key: siteKey, page: { $ne: null }, page_path: { $ne: null }, start_time: { $gte: Date.parse(`${firstDay}T00:00:00Z`) } } },
        { $group: {
            _id: {
                page: "$page",
                path: "$page_path",
                day: { $dateToString: { format: "%Y-%m-%d", date: { $toDate: { $convert: { input: "$start_time", to: "long", onError: null, onNull: null } } } } }
            },
            sessions: { $sum: 1 },
            desktop:  { $sum: { $cond: [{ $eq: ["$device_type", "mobile"] }, 0, 1] } },
            mobile:   { $sum: { $cond: [{ $eq: ["$device_type", "mobile"] }, 1, 0] } },
            // Count click events like live collection does; trimmed sessions fall back to their summary.
            clicks:   { $sum: { $cond: [
                { $gt: [{ $size: { $ifNull: ["$events", []] } }, 0] },
                { $size: { $filter: { input: "$events", cond: { $in: ["$$this.type", ["click", "tap"]] } } } },
                { $add: [{ $ifNull: ["$summary.clicks", 0] }, { $ifNull: ["$summary.taps", 0] }] }
            ] } }
        } },
        { $match: { "_id.day": { $ne: null } } },
        { $project: { _id: 0, site_key: siteKey, page: "$_id.page", path: "$_id.path", day: "$_id.day", sessions: 1, desktop: 1, mobile: 1, clicks: 1, rebuilt: { $literal: stamp } } },
        { $merge: { into: "page_days", on: ["site_key", "page", "path", "day"], whenMatched: "replace", whenNotMatched: "insert" } }
    ]).allowDiskUse(true);
    // Rows with no visits behind them go only once everything else has been replaced.
    await PageDay.deleteMany({ site_key: siteKey, day: { $gte: firstDay }, rebuilt: { $ne: stamp } });

    // The rebuilt rows lost their goal counts; the visits still carry their goal hits.
    const { recountGoal } = require("./goalHits");
    const account = await Account.findOne({ "sites.key": siteKey }, { sites: 1 }).lean();
    const site = account?.sites?.find(item => item.key === siteKey);
    for (const goal of site?.goals || []) await recountGoal(siteKey, goal.id, firstDay);
    return changed;
}

module.exports = { countSession, countPending, pageMembers, groupSizes, knownPaths, regroupSite, rebuildSite, regroupDays, dayOf };
