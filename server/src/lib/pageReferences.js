// The saved things that name a page group by its address: goals, funnels, main goals, recorded changes,
// analyses and page pictures.
const { AnalysisResult, PageShot } = require("../db/models");
const { splitPage, groupPath, parseRule } = require("./pageGroups");

const plain = item => (item?.toObject ? item.toObject() : item);

// The first goal or funnel that counts on one of these patterns, described for the owner.
function usedBy(site, patterns) {
    const uses = url => patterns.includes(splitPage(url || "").path);
    const goal = (site.goals || []).find(g => (g.pages || []).some(uses) || uses(g.match?.page));
    if (goal) return `the goal "${goal.name}"`;
    const funnel = (site.paths || []).find(p => (p.steps || []).some(uses));
    return funnel ? `the funnel "${funnel.name}"` : null;
}

// Edits the site in place; the caller saves it.
async function renameGroups(site, renamed) {
    if (!renamed.size) return;
    const rename = url => {
        const { origin, path } = splitPage(url || "");
        return renamed.has(path) ? origin + renamed.get(path) : url;
    };
    site.goals = (site.goals || []).map(plain).map(g => ({
        ...g, pages: (g.pages || []).map(rename), match: g.match?.page ? { ...g.match, page: rename(g.match.page) } : g.match
    }));
    site.paths = (site.paths || []).map(plain).map(p => ({ ...p, steps: p.steps.map(rename) }));
    site.main_goals = (site.main_goals || []).map(plain).map(m => ({ ...m, page: rename(m.page) }));
    site.page_changes = (site.page_changes || []).map(plain).map(c => ({ ...c, page: rename(c.page) }));
    for (const model of [AnalysisResult, PageShot]) {
        for (const page of await model.distinct("page", { site_key: site.key })) {
            if (rename(page) !== page) await model.updateMany({ site_key: site.key, page }, { $set: { page: rename(page) } });
        }
    }
}

// A page that joins a new group brings its main goal along, unless the group already has one.
function carryMainGoals(site, added) {
    const mains = (site.main_goals || []).map(plain);
    for (const { page, goal } of [...mains]) {
        const { origin, path } = splitPage(page);
        const group = origin + groupPath(path, added);
        if (group !== page && added.some(rule => parseRule(rule).pattern === splitPage(group).path) && !mains.some(m => m.page === group)) mains.push({ page: group, goal });
    }
    site.main_goals = mains;
}

module.exports = { usedBy, renameGroups, carryMainGoals };
