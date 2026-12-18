// Page-level facts that go with reaching a goal. Every visit still on the page at one moment is compared on what it had
// done by then and on whether it went on to reach the goal, so visits that reach the goal can't look different just
// because they stop being counted when they do. Each fact is tested with Benjamini-Hochberg correction.
const { Session, PageShot } = require("../db/models");
const { clickMatches, formMatches } = require("./goals");
const { sectionTimes } = require("./sectionAttention");
const { sourceName } = require("./sources");
const { twoSided } = require("./pvalue");
const { storedTarget } = require("./privacy");
const { withNumericEnd } = require("./visitTimes");

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 90;
const LIMIT = 5000;
const MIN_EACH_SIDE = 30;
const MIN_DIFFERENCE = 0.05;
const FALSE_DISCOVERY = 0.05;
const READ_MS = 10000;
const LANDMARKS_S = [5, 10, 20, 40, 80];
const MAX_PATTERNS = 8;
// Parts nearly every visit reaches tell the owner nothing.
const MAX_REACH = 0.9;

function sourceOf(referrer, origin) {
    const name = sourceName(referrer, origin);
    if (!name) return null;
    return name === "no referrer" ? "Came straight to the page, with no referrer" : `Came from ${name}`;
}

// When the visit reached the goal, in ms from its start. A page goal is reached by leaving for that page, so the visit's end.
function goalTime(session, goal) {
    if (goal.type === "click" || goal.type === "form") {
        const at = session.events.find(e => clickMatches(goal, e) || formMatches(goal, e));
        if (at) return at.timestamp - session.start_time;
    }
    return session.end_time - session.start_time;
}

// A visit is on the page at a moment if it hasn't ended and hasn't already reached the goal.
const stillThere = (v, ms) => v.endMs >= ms && !(v.reached && v.goalMs <= ms);

// The moment that leaves the most visits on the thinner side of the comparison, the later one when tied: more has
// happened by then.
function chooseLandmark(timed) {
    let best = null;
    for (const seconds of LANDMARKS_S) {
        const present = timed.filter(v => stillThere(v, seconds * 1000));
        const later = present.filter(v => v.reached).length;
        const score = Math.min(later, present.length - later);
        if (score >= MIN_EACH_SIDE && (!best || score >= best.score)) best = { seconds, score, present };
    }
    return best;
}

const upTo = (session, ms) => ({ ...session, events: session.events.filter(e => e.timestamp - session.start_time < ms), end_time: session.start_time + ms });

const sameText = (a, b) => Boolean(a && b) && a.trim().toLowerCase() === b.trim().toLowerCase();
const sectionAt = (layout, top) => layout?.sections?.find(s => top >= s.top && top < s.bottom) || null;

// The section holding the goal's own button: reaching the goal means scrolling back to it, so facts about it are circular.
function goalSection(goal, layout) {
    if (goal.type !== "click" || !layout) return null;
    const el = (layout.elements || []).find(e => (goal.match.text && sameText(e.text, goal.match.text)) || (goal.match.href && e.href === goal.match.href) || (goal.match.id && e.id === goal.match.id));
    return el ? sectionAt(layout, el.top)?.name || null : null;
}

function factsOf(session, goal, layout, origin, skipSection) {
    const facts = new Set();
    const pagePath = session.page_path || null;
    const source = sourceOf(session.referrer, origin);
    if (source) facts.add(source);
    for (const e of session.events) {
        if (e.type !== "click" && e.type !== "tap") continue;
        if (clickMatches(goal, e)) continue;
        const target = storedTarget(e);
        if (target?.text || target?.href) {
            // A link to another page ends the visit, so it can't go on to reach the goal and would only restate that.
            if (target.tag === "A" && target.href?.startsWith("/") && target.href !== pagePath) continue;
            facts.add(`Clicked “${target.text || target.href}”`);
        }
        else {
            const py = typeof e.py === "number" ? e.py : typeof e.viewport_midpoint === "number" ? e.viewport_midpoint - (e.viewport_height || 0) / 2 + e.y : null;
            const load = session.events.find(ev => ev.page_height);
            const y = py != null && load ? py * (layout?.height || load.page_height) / load.page_height : null;
            const picture = y != null && layout?.media?.find(m => y >= m.top && y <= m.top + m.height);
            facts.add(picture ? `Clicked the picture “${picture.name}”` : "Clicked something that isn't a button");
        }
    }
    const load = session.events.find(e => e.page_height && e.viewport_height);
    // An attention goal is defined by how far and how long a visit read, so section facts would only restate it.
    if (goal.type !== "attention" && layout?.sections?.length && load) {
        const { ms, seen, returned } = sectionTimes(session, { pageHeight: load.page_height, viewport: load.viewport_height }, layout.sections, layout.height / load.page_height);
        layout.sections.forEach((s, i) => {
            if (s.name === skipSection) return;
            if (i > 0 && seen[i]) facts.add(`Scrolled down to “${s.name}”`);
            if (ms[i] >= READ_MS) facts.add(`Had “${s.name}” on screen for ${READ_MS / 1000} s or more`);
            if (returned[i]) facts.add(`Came back to “${s.name}”`);
        });
    }
    return facts;
}

function benjaminiHochberg(rows) {
    const sorted = [...rows].sort((a, b) => a.p - b.p);
    let cutoff = -1;
    sorted.forEach((row, i) => { if (row.p <= ((i + 1) / sorted.length) * FALSE_DISCOVERY) cutoff = i; });
    return new Set(sorted.slice(0, cutoff + 1));
}

function visitsAtLandmark(sessions, goal, layout, origin) {
    const skip = goalSection(goal, layout);
    const timed = sessions.map(session => {
        const reached = (session.goal_hits || []).includes(goal.id);
        return { session, reached, endMs: session.end_time - session.start_time, goalMs: reached ? goalTime(session, goal) : Infinity };
    });
    const landmark = chooseLandmark(timed);
    if (!landmark) return { seconds: null, visits: [] };
    const ms = landmark.seconds * 1000;
    const visits = landmark.present.map(v => ({ id: v.session.session_id, reached: v.reached, facts: factsOf(upTo(v.session, ms), goal, layout, origin, skip) }));
    return { seconds: landmark.seconds, visits };
}

// Each fact's goal rate with and without it, tested against the pooled rate; empty when either side is too thin.
function factRows(visits) {
    const total = visits.length, reachedTotal = visits.filter(v => v.reached).length;
    if (reachedTotal < MIN_EACH_SIDE || total - reachedTotal < MIN_EACH_SIDE) return [];
    const counts = new Map();
    for (const v of visits) for (const fact of v.facts) {
        const row = counts.get(fact) || { fact, n: 0, hits: 0 };
        row.n++;
        if (v.reached) row.hits++;
        counts.set(fact, row);
    }
    return [...counts.values()].filter(row => row.n >= MIN_EACH_SIDE && total - row.n >= MIN_EACH_SIDE
        && !(row.fact.startsWith("Scrolled down to") && row.n / total > MAX_REACH)).map(row => {
        const withRate = row.hits / row.n, withoutRate = (reachedTotal - row.hits) / (total - row.n);
        const pooled = reachedTotal / total;
        const se = Math.sqrt(pooled * (1 - pooled) * (1 / row.n + 1 / (total - row.n)));
        return { ...row, total, reachedTotal, withRate, withoutRate, diff: withRate - withoutRate, p: se > 0 ? twoSided((withRate - withoutRate) / se) : 1 };
    });
}

const sides = row => ({ with: { visits: row.n, reached: row.hits }, without: { visits: row.total - row.n, reached: row.reachedTotal - row.hits } });

function patternsFor(sessions, goal, layout, origin) {
    const { seconds, visits } = visitsAtLandmark(sessions, goal, layout, origin);
    const total = visits.length, reachedTotal = visits.filter(v => v.reached).length;
    const rows = factRows(visits);
    const kept = benjaminiHochberg(rows);
    const patterns = rows.filter(row => kept.has(row) && Math.abs(row.diff) >= MIN_DIFFERENCE)
        .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, MAX_PATTERNS)
        .map(row => ({ fact: row.fact, ...sides(row) }));
    return { visits: total, reached: reachedTotal, after_s: seconds, tried: rows.length, patterns };
}

/** Within each group, the fact that goes most with reaching the goal more often: what to put in that group's path.
 * Tested across all groups together at the same false discovery rate. */
function leversFor(sessions, groups, goal, layout, origin) {
    const { visits } = visitsAtLandmark(sessions, goal, layout, origin);
    const byGroup = new Map();
    for (const v of visits) {
        const id = groups[v.id];
        if (id === undefined) continue;
        if (!byGroup.has(id)) byGroup.set(id, []);
        byGroup.get(id).push(v);
    }
    const rows = [...byGroup].flatMap(([id, members]) => factRows(members).map(row => ({ ...row, id })));
    const kept = benjaminiHochberg(rows);
    const out = {};
    for (const row of rows.filter(r => kept.has(r) && r.diff >= MIN_DIFFERENCE).sort((a, b) => b.diff - a.diff)) {
        if (out[row.id]) continue;
        out[row.id] = { fact: row.fact, ...sides(row) };
    }
    return out;
}

/** groups: each device's visit-to-group map from this run, for the per-group levers. */
async function goalPatterns(siteKey, page, goal, origin, groups = {}, windowDays = WINDOW_DAYS) {
    if (!goal || !page) return null;
    const shots = await PageShot.find({ site_key: siteKey, page, layout: { $exists: true } }, { device: 1, layout: 1, page_height: 1 }).lean();
    const out = {};
    for (const device of ["desktop", "mobile"]) {
        const shot = shots.find(s => s.device === device);
        const sessions = (await Session.find({
            site_key: siteKey, page, end_time: { $ne: null }, detailed: { $ne: false }, events_trimmed_at: { $exists: false },
            start_time: { $gte: Date.now() - windowDays * DAY_MS },
            ...(device === "mobile" ? { device_type: "mobile" } : { device_type: { $ne: "mobile" } })
        }, { session_id: 1, events: 1, start_time: 1, end_time: 1, goal_hits: 1, referrer: 1, page_path: 1, _id: 0 }).sort({ start_time: -1 }).limit(LIMIT).lean()).map(withNumericEnd);
        const layout = shot && { ...shot.layout, height: shot.page_height };
        out[device] = { goal: goal.name, ...patternsFor(sessions, goal, layout, origin), levers: groups[device] ? leversFor(sessions, groups[device], goal, layout, origin) : {} };
    }
    return out;
}

module.exports = { goalPatterns, patternsFor, leversFor, sourceOf, twoSided, benjaminiHochberg };
