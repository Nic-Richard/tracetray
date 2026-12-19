const { Session, AnalysisResult, DayStat } = require("../db/models");
const { readyDays, dayName, byTime } = require("./dayStats");
const { ENGAGED } = require("./tracking");
const { windowMeasures } = require("./compare");
const { interpretClusters } = require("./interpretClusters");
const { scrubSavedAnalysis } = require("./privacy");
const { within, countsOnly } = require("./planView");

const DAY_MS = 24 * 60 * 60 * 1000;

// Mobile sessions use touch and scroll events instead of cursor movement.
const INTERACTION_FILTER = {
    $or: [
        { "summary.mouse_moves": { $gt: 0 } },
        { "summary.taps": { $gt: 0 } },
        { "summary.scrolls": { $gt: 0 } }
    ]
};

function analysisPageFilter(page) {
    return page && page !== "all" ? page : { $in: ["all", null] };
}

async function getSessionCounts(siteKey, page, view = null) {
    const onePage = page && page !== "all";
    const rows = await DayStat.aggregate([
        { $match: await readyDays(siteKey, { since: view?.since ?? null }) },
        { $group: {
            _id: { mobile: "$mobile", ...(onePage ? { onPage: { $eq: ["$page", { $literal: page }] } } : {}) },
            visits: { $sum: "$visits" },
            interacted: { $sum: "$interacted" }
        } }
    ]);

    const counts = { total: 0, analysable: 0, desktop: 0, mobile: 0, siteAnalysable: 0 };
    for (const { _id, visits, interacted } of rows) {
        counts.siteAnalysable += interacted;
        if (onePage && !_id.onPage) continue;
        counts.total += visits;
        counts.analysable += interacted;
        counts[_id.mobile ? "mobile" : "desktop"] += interacted;
    }
    return counts;
}

// Signs that a page's visit count overstates its real audience.
async function getVisitQuality(siteKey, page, view = null) {
    const filter = within({ site_key: siteKey, end_time: { $ne: null }, ...(page && page !== "all" ? { page } : {}) }, countsOnly(view));
    const [total, interactive, short] = await Promise.all([
        Session.countDocuments(filter),
        Session.countDocuments({ ...filter, ...INTERACTION_FILTER }),
        Session.countDocuments({ ...filter, "summary.duration_ms": { $lt: 3000 } })
    ]);
    return { total, without_interaction: total - interactive, under_3_seconds: short };
}

// The per-visit data kept with the latest run is large and only the Visitors screen and group traces use it.
const PER_VISIT = { visitor_field: 1, visit_groups: 1 };

function latestFilter(siteKey, page, view) {
    const filter = { site_key: siteKey, page: analysisPageFilter(page) };
    if (view && view.since !== null) filter.ran_at = { $gte: new Date(view.since) };
    return filter;
}

async function latestVisitData(siteKey, page, view = null) {
    if (view?.hidden.length && (!page || page === "all")) return null;
    const row = await AnalysisResult.findOne(latestFilter(siteKey, page, view), { ran_at: 1, page: 1, scope: 1, goal: 1, ...PER_VISIT }).sort({ ran_at: -1 }).lean();
    return row?.visitor_field ? row : null;
}

async function latestAnalysis(siteKey, page, view = null) {
    // A site-wide analysis mixes in the pages past the plan's limit.
    if (view?.hidden.length && (!page || page === "all")) return null;
    const result = scrubSavedAnalysis(await AnalysisResult.findOne(latestFilter(siteKey, page, view), { visitor_field: 0, visit_groups: 0 }).sort({ ran_at: -1 }).lean());
    if (result?.interpretation?.source === "rules") {
        result.interpretation = interpretClusters({ desktop: result, mobile: result.mobile, pageUrl: result.page, goal: result.goal });
        result.interpretation.first_impression_note = null;
    }
    return result;
}

async function goalDays(filter, goalId) {
    const isMobile = { $eq: ["$device_type", "mobile"] };
    const onDesktop = cond => ({ $sum: { $cond: [{ $and: [cond, { $not: [isMobile] }] }, 1, 0] } });
    const hit = { $in: [{ $literal: goalId }, { $ifNull: ["$goal_hits", []] }] };
    return Session.aggregate([
        { $match: filter },
        { $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: { $toDate: { $convert: { input: "$start_time", to: "long", onError: 0, onNull: 0 } } } } },
            desktop: { $sum: { $cond: [isMobile, 0, 1] } },
            mobile: { $sum: { $cond: [isMobile, 1, 0] } },
            engaged: { $sum: { $cond: [ENGAGED, 1, 0] } },
            engaged_desktop: onDesktop(ENGAGED),
            reached: { $sum: { $cond: [hit, 1, 0] } },
            reached_desktop: onDesktop(hit)
        } }
    ]);
}

async function savedDays(siteKey, { cutoff, end, page, view }) {
    const since = Math.max(cutoff, view?.since ?? cutoff);
    const match = await readyDays(siteKey, { since, until: end });
    const onDevice = (mobile, field) => ({ $sum: { $cond: [{ $eq: ["$mobile", mobile] }, field, 0] } });
    return DayStat.aggregate([
        { $match: { ...match, ...(page ? { page } : {}) } },
        { $group: { _id: "$day", desktop: onDevice(false, "$visits"), mobile: onDevice(true, "$visits"), engaged: { $sum: "$engaged" }, engaged_desktop: onDevice(false, "$engaged") } }
    ]);
}

// `from`/`to` (YYYY-MM-DD, `to` exclusive) chart a fixed range such as a calendar month instead of the last N days.
async function getTimeseries(siteKey, { days = 14, page = null, from = null, to = null, view = null, goalId = null } = {}) {
    // Start at midnight UTC of the first charted day so the total matches the daily series.
    const firstDay = from || new Date(Date.now() - (days - 1) * DAY_MS).toISOString().slice(0, 10);
    const cutoff = Date.parse(`${firstDay}T00:00:00Z`);
    const end = to ? Date.parse(`${to}T00:00:00Z`) : null;
    if (from) days = Math.max(1, Math.ceil((Math.min(end, Date.now()) - cutoff) / DAY_MS));
    const filter = within({
        site_key: siteKey,
        end_time: { $ne: null },
        start_time: { $gte: cutoff, ...(end ? { $lt: end } : {}) },
        ...(page ? { page } : {})
    }, countsOnly(view));

    // Goal hits aren't saved with the day totals, so a goal chart still reads the visits.
    const rows = goalId ? await goalDays(filter, goalId) : await savedDays(siteKey, { cutoff, end, page, view });
    const byDay = Object.fromEntries(rows.map(({ _id, ...counts }) => [_id, { date: _id, ...counts }]));
    const emptyDay = { desktop: 0, mobile: 0, engaged: 0, engaged_desktop: 0, ...(goalId ? { reached: 0, reached_desktop: 0 } : {}) };
    const totalSessions = rows.reduce((sum, r) => sum + r.desktop + r.mobile, 0);
    const engagedTotal = rows.reduce((sum, r) => sum + r.engaged, 0);

    const series = [];
    for (let i = 0; i < days; i++) {
        const d = new Date(cutoff + i * DAY_MS).toISOString().slice(0, 10);
        series.push(byDay[d] || { date: d, ...emptyDay });
    }

    return {
        series,
        total_sessions:   totalSessions,
        engaged_sessions: engagedTotal,
        engagement_rate:  totalSessions > 0 ? engagedTotal / totalSessions : 0
    };
}

// Half-widths of the 95% range chance alone could move each week's figure.
function chanceMargins(m) {
    if (m.visits < 2) return null;
    const margin = sd => typeof sd === "number" ? 1.96 * sd / Math.sqrt(m.visits) : null;
    return {
        engaged: 1.96 * Math.sqrt(m.engaged * (1 - m.engaged) / m.visits),
        ...Object.fromEntries(Object.entries(m.deviation).map(([key, sd]) => [key, margin(sd)]))
    };
}

// Calendar weeks from Monday (UTC), like the goal chart, so two refreshes on the same day can't fake a trend.
// The last week is the current one, still in progress.
async function getUxTrends(siteKey, { page = "all", weeks = 8, since = null, now = Date.now() } = {}) {
    const WEEK_MS = 7 * DAY_MS;
    const today = Math.floor(now / DAY_MS) * DAY_MS;
    const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS;
    const oldest = since ? new Date(since).getTime() : -Infinity;
    const windows = [];
    for (let i = weeks - 1; i >= 0; i--) {
        const from = monday - i * WEEK_MS;
        if (from + WEEK_MS > oldest) windows.push({ from, to: Math.min(from + WEEK_MS, now) });
    }
    const pageKey = page === "all" ? null : page;
    const measured = await Promise.all(windows.map(w => windowMeasures(siteKey, pageKey, Math.max(w.from, oldest), w.to)));
    const points = windows.map((w, i) => {
        const m = measured[i];
        return {
            week_start:        new Date(w.from).toISOString(),
            visits:            m.visits,
            engaged:           m.visits ? m.engaged : null,
            time_on_page_ms:   m.visits ? m.timeOnPage : null,
            actions_per_visit: m.visits ? m.actionsPerVisit : null,
            scroll_depth:      m.scrollDepth,
            phone_share:       m.visits ? m.phoneShare : null,
            margin:            chanceMargins(m)
        };
    });
    return { page, points };
}

async function getPages(siteKey, { view = null, days = null, now = Date.now() } = {}) {
    const from = days ? dayName((Math.floor(now / DAY_MS) - (days - 1)) * DAY_MS) : null;
    const match = await readyDays(siteKey, { since: view?.since ?? null, now });
    const pages = await DayStat.aggregate([
        { $match: { ...match, page: { $ne: null } } },
        { $group: {
            _id:        "$page",
            sessions:   { $sum: from === null ? "$visits" : { $cond: [{ $gte: ["$day", from] }, "$visits", 0] } },
            analysable: { $sum: "$interacted" },
            last_seen:  { $max: "$last_seen" }
        }},
        { $sort: { sessions: -1, last_seen: -1 } }
    ]);

    return pages.map(p => ({
        page:       p._id,
        sessions:   p.sessions,
        analysable: p.analysable,
        last_seen:  p.last_seen
    }));
}

async function getPagesDaily(siteKey, { days, view = null, now = Date.now() }) {
    const start = (Math.floor(now / DAY_MS) - (days - 1)) * DAY_MS;
    const match = await readyDays(siteKey, { since: Math.max(start, view?.since ?? start), now });
    const rows = await DayStat.aggregate([
        { $match: { ...match, page: { $ne: null } } },
        { $group: { _id: { page: "$page", mobile: "$mobile", day: "$day" }, visits: { $sum: "$visits" } } }
    ]);
    const empty = () => ({ from: new Date(start).toISOString().slice(0, 10), desktop: new Array(days).fill(0), mobile: new Array(days).fill(0) });
    const pages = new Map();
    for (const { _id, visits } of rows) {
        const day = Math.round((Date.parse(`${_id.day}T00:00:00Z`) - start) / DAY_MS);
        if (day < 0 || day >= days) continue;
        if (!pages.has(_id.page)) pages.set(_id.page, empty());
        pages.get(_id.page)[_id.mobile ? "mobile" : "desktop"][day] += visits;
    }
    return page => pages.get(page) || empty();
}

function topCounts(counts, limit, key) {
    return Object.entries(counts)
        .sort((a, b) => b[1] - a[1]).slice(0, limit)
        .map(([value, count]) => ({ [key]: value, count }));
}

const JOURNEY_GAP_MS = 30 * 60 * 1000;

const MAX_TALLY_KEYS = 50000;

const timeOf = value => typeof value === "number" ? value : Date.parse(value) || null;

// One journey per visitor until they've been away for 30 minutes, matching Google Analytics' session rule.
// Visitor IDs change daily, so a journey can't outlive the day either.
function splitJourneys(sessions) {
    const open = new Map();
    const journeys = [];
    for (const s of sessions) {
        const start = timeOf(s.start_time);
        const current = open.get(s.visitor_id);
        if (current && start !== null && current.lastActive !== null && start - current.lastActive <= JOURNEY_GAP_MS) {
            current.pages.push(s.page);
        } else {
            const journey = { pages: [s.page], lastActive: null };
            journeys.push(journey);
            open.set(s.visitor_id, journey);
        }
        const last = open.get(s.visitor_id);
        last.lastActive = Math.max(last.lastActive || 0, timeOf(s.end_time) || start || 0) || null;
    }
    return journeys.map(j => j.pages);
}

// Visitor IDs change daily, so each day's journeys are complete and their tallies simply add up.
async function countJourneys(siteKey, from, to) {
    const cursor = Session.find(
        { site_key: siteKey, start_time: { $gte: from, $lt: to }, end_time: { $ne: null }, visitor_id: { $ne: null }, page: { $ne: null } },
        { _id: 0, visitor_id: 1, page: 1, device_type: 1, start_time: 1, end_time: 1 }
    ).sort({ start_time: 1 }).hint(await byTime()).lean().cursor();
    const visits = { desktop: [], mobile: [] };
    for await (const s of cursor) visits[s.device_type === "mobile" ? "mobile" : "desktop"].push(s);

    const rows = [];
    for (const [device, seen] of Object.entries(visits)) {
        const lists = { entry: new Map(), exit: new Map(), move: new Map(), path: new Map(), route: new Map(), all: new Map() };
        // Distinct moves and routes can run into millions on big sites, so each list stops taking new ones at a cap.
        const bump = (list, key) => {
            if (!lists[list].has(key) && lists[list].size >= MAX_TALLY_KEYS) return;
            lists[list].set(key, (lists[list].get(key) || 0) + 1);
        };
        for (const pages of splitJourneys(seen)) {
            bump("entry", pages[0]);
            bump("exit", pages[pages.length - 1]);
            for (let i = 0; i < pages.length - 1; i++) bump("move", `${pages[i]} -> ${pages[i + 1]}`);
            bump("path", pages.slice(0, 3).join(" → "));
            bump("route", JSON.stringify(pages.slice(0, FLOW_STEPS)));
            bump("all", "journeys");
            if (pages.length > 1) bump("all", "multi_page");
        }
        for (const [list, counts] of Object.entries(lists)) {
            for (const [key, n] of counts) rows.push({ mobile: device === "mobile", list, key, n });
        }
    }
    return rows;
}

const readyJourneys = (siteKey, options) => readyDays(siteKey, { ...options, kind: "journeys", count: countJourneys });

// The saved journey tallies for a range of days, added together. Ties go by name.
async function journeyTallies(siteKey, { since, until = null, device, view, lists, now }) {
    const match = await readyJourneys(siteKey, { since: Math.max(since, view?.since ?? since), until, now });
    const rows = await DayStat.aggregate([
        { $match: { ...match, list: { $in: lists }, ...(device ? { mobile: device === "mobile" } : {}) } },
        { $group: { _id: { list: "$list", key: "$key" }, n: { $sum: "$n" } } },
        { $sort: { n: -1, "_id.key": 1 } }
    ]).allowDiskUse(true);
    const tallies = Object.fromEntries(lists.map(list => [list, []]));
    for (const { _id, n } of rows) tallies[_id.list].push([_id.key, n]);
    return tallies;
}

async function getJourney(siteKey, { days = 30, now = Date.now(), from = null, to = null, device = null, view = null } = {}) {
    const since = from ? Date.parse(`${from}T00:00:00Z`) : (Math.floor(now / DAY_MS) - (days - 1)) * DAY_MS;
    const until = to ? Date.parse(`${to}T00:00:00Z`) + DAY_MS : null;
    const tallies = await journeyTallies(siteKey, { since, until, device, view, now, lists: ["entry", "exit", "move", "path", "all"] });
    const top = (list, limit, key) => tallies[list].slice(0, limit).map(([value, count]) => ({ [key]: value, count }));
    const all = Object.fromEntries(tallies.all);
    const total = all.journeys || 0, multiPage = all.multi_page || 0;
    const views = new Map(tallies.entry);
    for (const [move, n] of tallies.move) {
        const page = move.slice(move.indexOf(" -> ") + 4);
        views.set(page, (views.get(page) || 0) + n);
    }

    return {
        days,
        total_visitors:       total,
        multi_page_visitors:  multiPage,
        single_page_visitors: total - multiPage,
        top_entries:          top("entry", 10, "page"),
        top_exits:            top("exit", 10, "page").map(row => ({ ...row, views: Math.max(row.count, views.get(row.page) || 0) })),
        top_transitions:      top("move", 15, "path"),
        top_paths:            top("path", 10, "path")
    };
}

const FLOW_STEPS = 5;
const FLOW_PAGES = 8;
const FLOW_ROUTES = 400;

// Pages beyond the busiest few fold into "Other" so the flow stays readable.
function flowTally() {
    const routes = new Map(), through = new Map();
    let total = 0;
    return {
        add(pages, n = 1) {
            const steps = pages.slice(0, FLOW_STEPS);
            const key = JSON.stringify(steps);
            if (!routes.has(key) && routes.size >= MAX_TALLY_KEYS) return;
            routes.set(key, (routes.get(key) || 0) + n);
            for (const page of new Set(steps)) through.set(page, (through.get(page) || 0) + n);
            total += n;
        },
        result() {
            const kept = new Set([...through].sort((a, b) => b[1] - a[1]).slice(0, FLOW_PAGES).map(([page]) => page));
            const folded = new Map();
            for (const [key, n] of routes) {
                const folds = JSON.stringify(JSON.parse(key).map(page => (kept.has(page) ? page : null)));
                folded.set(folds, (folded.get(folds) || 0) + n);
            }
            const shown = [...folded].sort((a, b) => b[1] - a[1]).slice(0, FLOW_ROUTES);
            return {
                total,
                covered: shown.reduce((sum, [, n]) => sum + n, 0),
                routes: shown.map(([key, n]) => ({ steps: JSON.parse(key), n }))
            };
        }
    };
}

async function getFlow(siteKey, { from, to, device = null, view = null } = {}) {
    const since = Date.parse(`${from}T00:00:00Z`), until = Date.parse(`${to}T00:00:00Z`) + DAY_MS;
    const tallies = await journeyTallies(siteKey, { since, until, device, view, lists: ["route"] });
    const tally = flowTally();
    for (const [route, n] of tallies.route) tally.add(JSON.parse(route), n);
    return { from, to, device, ...tally.result() };
}

function referrerHost(referrer, ownHost = null) {
    if (!referrer) return "direct";
    try {
        const host = new URL(referrer).hostname.replace(/^www\./, "");
        if (!host) return "direct";
        return ownHost && (host === ownHost || host.endsWith(`.${ownHost}`)) ? "internal (moving between your pages)" : host;
    } catch { return "other"; }
}

async function getReferrers(siteKey, { days = 30, page = null, limit = 15, ownHost = null, from = null, to = null, view = null } = {}) {
    const start = from ? Date.parse(`${from}T00:00:00Z`) : (Math.floor(Date.now() / DAY_MS) - (days - 1)) * DAY_MS;
    const end = to ? { $lt: Date.parse(`${to}T00:00:00Z`) } : {};
    const rows = await Session.aggregate([
        { $match: within({ site_key: siteKey, end_time: { $ne: null }, start_time: { $gte: start, ...end }, ...(page ? { page } : {}) }, countsOnly(view)) },
        { $group: { _id: "$referrer", n: { $sum: 1 } } }
    ]);
    const counts = {};
    for (const row of rows) {
        const host = referrerHost(row._id, ownHost);
        counts[host] = (counts[host] || 0) + row.n;
    }
    return { days, total_sessions: rows.reduce((sum, row) => sum + row.n, 0), sources: topCounts(counts, limit, "source") };
}

module.exports = {
    splitJourneys,
    getSessionCounts,
    getVisitQuality,
    latestAnalysis,
    latestVisitData,
    getTimeseries,
    getUxTrends,
    getPages,
    getPagesDaily,
    getJourney,
    readyJourneys,
    getFlow,
    flowTally,
    getReferrers,
    referrerHost
};
