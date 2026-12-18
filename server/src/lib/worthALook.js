const { getPages, latestAnalysis } = require("./siteData");
const { sectionAttention } = require("./sectionAttention");

const PAGES_CHECKED = 3;
const MIN_PAGE_VISITS = 50;
const MIN_DEAD_SHARE = 0.05;
const MAX_FINDINGS = 4;

const percent = value => `${Math.round(value * 100)}%`;

function deadClick(page, attention) {
    const spot = (attention?.dead || []).find(d => d.share >= MIN_DEAD_SHARE);
    if (!spot) return null;
    const where = spot.picture && spot.name ? `the ${spot.name}` : "one spot";
    return {
        kind: "dead", page, size: spot.share, tab: "attention", figure: spot.share,
        headline: `${percent(spot.share)} click ${where}, and nothing happens`,
        detail: `${percent(spot.rage_share)} of them click again. ${spot.visits.toLocaleString()} visits.`
    };
}

function strongestPattern(page, result) {
    let best = null;
    for (const device of ["desktop", "mobile"]) {
        const goal = (device === "desktop" ? result : result?.mobile)?.goal_patterns;
        for (const p of goal?.patterns || []) {
            if (p.holds === false || !p.with.visits || !p.without.visits) continue;
            const withRate = p.with.reached / p.with.visits, withoutRate = p.without.reached / p.without.visits;
            const size = Math.abs(withRate - withoutRate);
            if (!best || size > best.size) best = { size, p, withRate, withoutRate, goal: goal.goal, device };
        }
    }
    if (!best) return null;
    const { p, withRate, withoutRate, goal, device } = best;
    return {
        kind: "pattern", page, size: best.size, tab: "visitors", figure: withRate, device,
        headline: `${p.fact}: ${percent(withRate)} reach ${goal}, against ${percent(withoutRate)} without it`,
        detail: `${p.with.visits.toLocaleString()} ${device === "mobile" ? "phone" : "desktop"} visits with it.`
    };
}

// Plain counts and confirmed patterns only: nothing here needs a model to have found it.
async function worthALook(siteKey, view = null, now = Date.now()) {
    const hidden = new Set(view?.hidden || []);
    const pages = (await getPages(siteKey, { view, days: 30, now }))
        .filter(p => p.sessions >= MIN_PAGE_VISITS && !hidden.has(p.page)).slice(0, PAGES_CHECKED);
    const found = [];
    for (const { page } of pages) {
        const [attention, result] = await Promise.all([sectionAttention(siteKey, page, view), latestAnalysis(siteKey, page, view)]);
        for (const finding of [deadClick(page, attention), strongestPattern(page, result)]) if (finding) found.push(finding);
    }
    return found.sort((a, b) => b.size - a.size).slice(0, MAX_FINDINGS);
}

module.exports = { worthALook, deadClick, strongestPattern };
