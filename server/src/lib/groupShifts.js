// Visitor-group shares from an analysis, named as the dashboard names them, and the group that
// moved most between two analyses of the same page.
function groupShares(result, device = "desktop") {
    if (!result) return null;
    const mobile = device === "mobile";
    const source = mobile ? result.mobile : result;
    // Groups that didn't hold up aren't real, so they can't shift.
    if (source?.structure === "none") return [];
    const clusters = source?.clusters || [];
    // Every visit on the device, as on the group cards, including those that never interacted.
    const total = clusters.reduce((sum, c) => sum + (c.n || 0), source?.inactive_count || 0) || 1;
    const interpretation = result.interpretation || result.ai_interpretation || {};
    const stories = (mobile ? interpretation.mobile_cluster_stories : interpretation.cluster_stories) || {};
    return clusters.map(c => ({ id: c.id, group: stories[c.id]?.headline || c.label, track: c.track?.id || null, share: (c.n || 0) / total }));
}

// Groups are compared by their tracked identity, so a group that was only renamed doesn't count as one group
// vanishing and another appearing. Analyses from before tracking fall back to names. Both runs need groups that held
// up, or a page going from "no groups" to "some" would read as every group growing from nothing, and the later run's
// own shift test has to have found the group's share moving, so a gap between two runs alone is never reported.
function biggestShift(before, after, minShift) {
    const then = groupShares(before) || [], now = groupShares(after) || [];
    if (!then.length || !now.length) return null;
    const confirmed = new Set(Object.entries(after.shifts?.groups || {}).filter(([, g]) => g?.event).map(([id]) => Number(id)));
    const tracked = now.some(g => g.track) && then.some(g => g.track);
    const keyOf = g => tracked && g.track ? g.track : g.group;
    const earlier = new Map(then.map(g => [keyOf(g), g.share]));
    let best = null;
    for (const g of now) {
        if (!confirmed.has(g.id)) continue;
        // Without a match in the earlier run there's no share to report, unless the group is new.
        const from = earlier.get(keyOf(g)) ?? (after.shifts.groups[g.id].event === "appeared" ? 0 : null);
        if (from === null) continue;
        const shift = { group: g.group, from, to: g.share };
        if (Math.abs(shift.to - shift.from) >= minShift && (!best || Math.abs(shift.to - shift.from) > Math.abs(best.to - best.from))) best = shift;
    }
    return best;
}

module.exports = { groupShares, biggestShift };
