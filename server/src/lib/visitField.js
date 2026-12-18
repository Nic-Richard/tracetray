// What the Visitors screen draws, and which group each visit is in, kept with the latest analysis of a page. Both are
// large, so latestAnalysis leaves them out and only the routes that draw from them read them.

// Group numbers are single digits (at most five groups), so a visit's group is one character beside its ID.
function packGroups(map) {
    if (!map) return null;
    const ids = Object.keys(map);
    return { ids, groups: ids.map(id => map[id]).join("") };
}

function unpackGroups(packed) {
    if (!packed?.ids || typeof packed.groups !== "string") return null;
    return Object.fromEntries(packed.ids.map((id, i) => [id, Number(packed.groups[i])]));
}

// Moves the per-visit data out of the result fields the dashboard reads, so it is stored once and apart from them.
function detachVisitData(result, groups) {
    const field = { desktop: result.field || null, mobile: result.mobile?.field || null };
    delete result.field;
    if (result.mobile) delete result.mobile.field;
    result.visitor_field = field;
    result.visit_groups = { desktop: packGroups(groups.desktop), mobile: packGroups(groups.mobile) };
}

module.exports = { packGroups, unpackGroups, detachVisitData };
