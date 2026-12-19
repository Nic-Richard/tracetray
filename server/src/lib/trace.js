// Only aggregates leave this file, never one visit's path.
const { Session, PageShot } = require("../db/models");
const { RECENT_SESSION_LIMIT } = require("../config");
const { mainGoalFor } = require("./goalHits");
const { clickMatches, formMatches } = require("./goals");
const { within } = require("./planView");
const { screenClock } = require("./visitTimes");
const { unpackGroups } = require("./visitField");
const { latestVisitData } = require("./siteData");

const DAY_MS = 24 * 60 * 60 * 1000;
const STEP_S = 2, STEPS = 46, ROWS = 24;
const DECIDE_STEPS = 3;
const CELL_FLOOR = 10, MIN_VISITS = 30;
const CHANCE_FLOOR = 20, CHANCE_VISITS = 400;
const CHANGE_DAYS = 14;

const quantile = (sorted, q) => {
    const at = (sorted.length - 1) * q, low = Math.floor(at);
    return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
};
const median = values => quantile([...values].sort((a, b) => a - b), 0.5);
const round = value => Math.round(value * 1000) / 1000;

// A click or form goal has a moment in the visit and a page goal comes after it. An attention goal is judged on
// the whole visit, so there's no "before" to compare.
const splits = goal => ["click", "form", "page"].includes(goal?.type);

function hitAt(goal, session, clock) {
    if (!(session.goal_hits || []).includes(goal.id)) return Infinity;
    if (goal.type === "page") return "end";
    const hit = session.events.find(e => clickMatches(goal, e) || formMatches(goal, e));
    const at = hit ? clock(hit.timestamp) / 1000 : NaN;
    return Number.isFinite(at) ? at : null;
}

function readVisit(session, pageHeight, goal) {
    const start = Number(session.start_time);
    const end = typeof session.end_time === "number" ? session.end_time : Date.parse(session.end_time);
    const events = session.events || [];
    const load = events.find(e => e.type === "page_load" && e.page_height) || events.find(e => e.page_height);
    if (!(end >= start) || !(load?.page_height > 0) || !(load.viewport_height > 0)) return null;

    const scale = pageHeight / load.page_height;
    const scrolls = events.filter(e => e.type === "scroll" && Number.isFinite(e.to) && Number.isFinite(e.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
    const clock = screenClock({ events, start_time: start });
    const duration = clock(end) / 1000;
    const ys = [];
    let top = 0, next = 0;
    for (let t = 0; t < STEPS && t * STEP_S <= duration; t++) {
        while (next < scrolls.length && clock(scrolls[next].timestamp) / 1000 <= t * STEP_S) top = scrolls[next++].to;
        ys.push(Math.min(0.999, Math.max(0, (top + load.viewport_height / 2) * scale / pageHeight)));
    }

    // null: marked as reached, but the moment isn't in the stored events.
    let hit = null;
    if (splits(goal)) {
        hit = hitAt(goal, { ...session, events }, clock);
        if (hit === "end") hit = duration + 0.001;
    }
    return { ys, hit, view: load.viewport_height * scale / pageHeight };
}

function cohort(visits, untilGoal = false) {
    if (visits.length < MIN_VISITS) return null;
    const cells = [], here = [], raw = [];
    for (let t = 0; t < STEPS; t++) {
        const at = [], rows = new Array(ROWS).fill(0);
        for (const visit of visits) {
            if (t >= visit.ys.length || (untilGoal && visit.hit <= t * STEP_S)) continue;
            at.push(visit.ys[t]);
            rows[Math.floor(visit.ys[t] * ROWS)]++;
        }
        here.push(at.length);
        rows.forEach((n, row) => { if (n >= CELL_FLOOR) cells.push(t, row, n); });
        raw.push(at.length >= MIN_VISITS ? median(at) : null);
    }
    const mid = raw.map((value, t) => {
        if (value === null) return null;
        const near = raw.slice(Math.max(0, t - 1), t + 2).filter(v => v !== null);
        return round(near.length === 3 ? median(near) : value);
    });
    return { visits: visits.length, cells, mid, here };
}

// Of the visits still here and short of the goal, by the section mid-screen, how many went on to reach it.
function chanceFromHere(visits, sections, pageHeight) {
    const bySection = new Array(sections.length);
    const sectionAt = y => {
        let found = -1;
        sections.forEach((s, i) => { if (s.top / pageHeight <= y && (found < 0 || s.top >= sections[found].top)) found = i; });
        return found;
    };
    return Array.from({ length: STEPS }, (_, t) => {
        for (let i = 0; i < sections.length; i++) bySection[i] = [0, 0];
        for (const visit of visits) {
            if (t >= visit.ys.length || visit.hit <= t * STEP_S) continue;
            const section = sectionAt(visit.ys[t]);
            if (section < 0) continue;
            bySection[section][0]++;
            if (visit.hit !== Infinity) bySection[section][1]++;
        }
        return bySection.map(cell => (cell[0] >= CHANCE_FLOOR ? cell : null));
    });
}

function decisionMoments(reached) {
    const bins = new Array(Math.ceil(STEPS / DECIDE_STEPS)).fill(0);
    for (const visit of reached) {
        const bin = Math.floor(Math.max(0, visit.hit) / (STEP_S * DECIDE_STEPS));
        if (bin < bins.length) bins[bin]++;
    }
    return { steps: DECIDE_STEPS, counts: bins.map(n => (n >= CELL_FLOOR ? n : null)) };
}

function goalButton(goal, elements, pageHeight) {
    if (goal?.type !== "click") return null;
    const el = elements.find(e => clickMatches(goal, { type: "click", target: e }));
    return el && el.top + el.height / 2 <= pageHeight ? round((el.top + el.height / 2) / pageHeight) : null;
}

function buildTrace({ shot, sessions, goal = null, change = null }) {
    const height = shot?.page_height, sections = shot?.layout?.sections;
    if (!(height > 0) || !sections?.length) return null;
    const read = list => list.map(s => readVisit(s, height, goal)).filter(Boolean);
    const visits = read(sessions);
    const all = cohort(visits);
    if (!all) return null;

    let outcome = null;
    if (splits(goal)) {
        const known = visits.filter(v => v.hit !== null);
        const reachedVisits = known.filter(v => v.hit !== Infinity);
        const reached = cohort(reachedVisits, true);
        const missed = cohort(known.filter(v => v.hit === Infinity));
        if (reached && missed) {
            outcome = {
                name: goal.name,
                after_visit: goal.type === "page",
                button: goalButton(goal, shot.layout.elements || [], height),
                reached,
                missed,
                decide: goal.type === "page" ? null : decisionMoments(reachedVisits),
                chance: known.length >= CHANCE_VISITS ? chanceFromHere(known, sections, height) : null
            };
        }
    }

    let aroundChange = null;
    if (change) {
        const before = cohort(read(change.before)), after = cohort(read(change.after));
        if (before && after) aroundChange = { day: change.day, note: change.note, days: CHANGE_DAYS, before, after };
    }

    return {
        step: STEP_S, steps: STEPS, rows: ROWS, floor: CELL_FLOOR,
        view: round(median(visits.map(v => v.view))),
        sections: sections.map(s => ({ name: s.name, top: round(s.top / height), bottom: round(s.bottom / height) })),
        all,
        goal: outcome,
        change: aroundChange
    };
}

function changeWindows(changes, page, now = Date.now()) {
    const ready = changes
        .filter(c => c.page === page)
        .map(c => ({ day: c.day, note: c.note || null, at: Date.parse(`${c.day}T00:00:00Z`) }))
        .filter(c => c.at + (CHANGE_DAYS + 1) * DAY_MS <= now)
        .sort((a, b) => b.at - a.at)[0];
    if (!ready) return null;
    const { day, note, at } = ready;
    return { day, note, before: [at - CHANGE_DAYS * DAY_MS, at], after: [at + DAY_MS, at + (CHANGE_DAYS + 1) * DAY_MS] };
}

async function pageTrace(site, page, device, { view = null, group = null, now = Date.now() } = {}) {
    const shot = await PageShot.findOne({ site_key: site.key, page, device, error: null, layout: { $exists: true } }, { layout: 1, page_height: 1 }).lean();
    if (!shot) return null;
    const base = {
        site_key: site.key, page, end_time: { $ne: null }, detailed: { $in: [true, null] }, events_trimmed_at: { $exists: false },
        device_type: device === "mobile" ? "mobile" : { $ne: "mobile" }
    };
    const load = (dates = {}) => Session.find({ ...base, ...dates }, { events: 1, start_time: 1, end_time: 1, goal_hits: 1, session_id: 1, _id: 0 })
        .sort({ start_time: -1 }).limit(RECENT_SESSION_LIMIT).lean();
    const shown = (site.page_changes || []).filter(c => !view?.sinceDay || c.day >= view.sinceDay);
    const windows = changeWindows(shown, page, now);
    const during = ([from, to]) => load({ start_time: { $gte: from, $lt: to } });
    if (group !== null) return groupTrace({ site, page, device, view, group, shot, load });
    const [goal, sessions, before, after] = await Promise.all([
        mainGoalFor(site.key, page), load(within({}, view)), windows ? during(windows.before) : [], windows ? during(windows.after) : []
    ]);
    return buildTrace({ shot, sessions, goal, change: windows && { ...windows, before, after } });
}

// The trace of one visitor group, from the visits the latest analysis put in it. Change windows compare everyone, so they are left out.
async function groupTrace({ site, page, device, view, group, shot, load }) {
    const stored = await latestVisitData(site.key, page, view);
    const members = unpackGroups(stored?.visit_groups?.[device]);
    if (!members) return null;
    const [goal, sessions] = await Promise.all([mainGoalFor(site.key, page), load(within({}, view))]);
    return buildTrace({ shot, sessions: sessions.filter(s => members[s.session_id] === group), goal });
}

// Each group's usual position down the page over the first minute, beside everyone's, from the sessions loaded once.
async function groupRoutes(site, page, device, { view = null } = {}) {
    const stored = await latestVisitData(site.key, page, view);
    const members = unpackGroups(stored?.visit_groups?.[device]);
    const shot = await PageShot.findOne({ site_key: site.key, page, device, error: null, layout: { $exists: true } }, { page_height: 1 }).lean();
    if (!members || !(shot?.page_height > 0)) return null;
    const sessions = await Session.find({
        site_key: site.key, page, end_time: { $ne: null }, detailed: { $in: [true, null] }, events_trimmed_at: { $exists: false },
        device_type: device === "mobile" ? "mobile" : { $ne: "mobile" }, ...within({}, view)
    }, { events: 1, start_time: 1, end_time: 1, session_id: 1, _id: 0 }).sort({ start_time: -1 }).limit(RECENT_SESSION_LIMIT).lean();
    const byGroup = {}, all = [];
    for (const session of sessions) {
        const visit = readVisit(session, shot.page_height, null);
        if (!visit) continue;
        all.push(visit);
        const group = members[session.session_id];
        if (group !== undefined) (byGroup[group] ||= []).push(visit);
    }
    const everyone = cohort(all);
    if (!everyone) return null;
    return { step: STEP_S, all: everyone.mid, groups: Object.fromEntries(Object.entries(byGroup).map(([id, list]) => [id, cohort(list)?.mid ?? null])) };
}

module.exports = { pageTrace, groupRoutes, buildTrace, changeWindows };
