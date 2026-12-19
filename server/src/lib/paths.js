// Funnels: an ordered set of pages, such as product, cart, checkout. A journey counts as reaching a step
// once it has reached every earlier step first; other pages in between don't matter.
const crypto = require("crypto");
const { Session, DayStat } = require("../db/models");
const { readyDays, forgetDays, byTime } = require("./dayStats");
const { journeysOf, pageNames } = require("./goals");

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_STEPS = 2;
const MAX_STEPS = 6;

const clean = value => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";

// Returns { path } or { error }.
function parsePath(input) {
    const name = clean(input?.name).slice(0, 60);
    const steps = (Array.isArray(input?.steps) ? input.steps : []).map(s => clean(s).slice(0, 2000)).filter(s => /^https?:\/\//.test(s));
    if (!name) return { error: "give the funnel a name" };
    if (steps.length < MIN_STEPS || steps.length > MAX_STEPS) return { error: `a funnel has ${MIN_STEPS} to ${MAX_STEPS} pages` };
    if (new Set(steps).size !== steps.length) return { error: "each page can only be one step" };
    return { path: { id: "p" + crypto.randomBytes(6).toString("base64url"), name, steps } };
}

function stepsReached(journey, steps) {
    let reached = 0;
    for (const visit of journey) {
        if (reached < steps.length && pageNames(visit).includes(steps[reached])) reached++;
    }
    return reached;
}

// One day's journeys that reached each step, for every funnel at once so the visits are read only one time.
async function countFunnels(siteKey, funnels, from, to) {
    const cursor = Session.find(
        { site_key: siteKey, visitor_id: { $ne: null }, start_time: { $gte: from, $lt: to } },
        { _id: 0, visitor_id: 1, page: 1, page_path: 1, device_type: 1, start_time: 1, end_time: 1 }
    ).sort({ start_time: 1 }).hint(await byTime()).lean().cursor();
    const visitors = new Map();
    for await (const s of cursor) {
        if (!visitors.has(s.visitor_id)) visitors.set(s.visitor_id, []);
        visitors.get(s.visitor_id).push(s);
    }

    const counts = funnels.map(steps => steps.map(() => ({ desktop: 0, mobile: 0 })));
    for (const visits of visitors.values()) {
        for (const journey of journeysOf(visits)) {
            const device = journey[0].device_type === "mobile" ? "mobile" : "desktop";
            funnels.forEach((steps, f) => {
                const reached = stepsReached(journey, steps);
                for (let i = 0; i < reached; i++) counts[f][i][device]++;
            });
        }
    }
    return counts;
}

const funnelKind = steps => "funnel:" + crypto.createHash("sha1").update(steps.join("\n")).digest("base64url");

// Journeys over the last `days` that reached each step, overall and by the device the journey started on.
async function pathFunnels(siteKey, funnels, { days = 30, now = Date.now(), settle = false } = {}) {
    const since = (Math.floor(now / DAY_MS) - (days - 1)) * DAY_MS;
    // Funnels being counted for the same day share one read of its visits.
    const reads = new Map();
    const results = [];
    for (const [f, steps] of funnels.entries()) {
        const count = async (key, from, to) => {
            if (!reads.has(from)) reads.set(from, countFunnels(key, funnels, from, to));
            const counted = (await reads.get(from))[f];
            return counted.flatMap((byDevice, i) => ["desktop", "mobile"].filter(device => byDevice[device])
                .map(device => ({ list: "step", key: String(i), mobile: device === "mobile", n: byDevice[device] })));
        };
        const match = await readyDays(siteKey, { kind: funnelKind(steps), count, since, now, settle });
        const rows = await DayStat.aggregate([
            { $match: match },
            { $group: { _id: { key: "$key", mobile: "$mobile" }, n: { $sum: "$n" } } }
        ]);
        const totals = steps.map(page => ({ page, all: 0, desktop: 0, mobile: 0 }));
        for (const { _id, n } of rows) {
            totals[_id.key].all += n;
            totals[_id.key][_id.mobile ? "mobile" : "desktop"] += n;
        }
        results.push({ days, steps: totals });
    }
    return results;
}

const forgetFunnel = (siteKey, steps) => forgetDays(siteKey, { kind: funnelKind(steps) });

const pathFunnel = async (siteKey, steps, options) => (await pathFunnels(siteKey, [steps], options))[0];

module.exports = { parsePath, pathFunnel, pathFunnels, forgetFunnel, stepsReached, MAX_STEPS };
