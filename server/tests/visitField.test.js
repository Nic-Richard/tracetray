const assert = require("node:assert/strict");
const { test } = require("node:test");
const { packGroups, unpackGroups, detachVisitData } = require("../src/lib/visitField");

test("each visit's group is stored as one character beside its ID and read back the same", () => {
    const map = { a1: 0, b2: 3, c3: 1 };
    const packed = packGroups(map);
    assert.deepEqual(packed, { ids: ["a1", "b2", "c3"], groups: "031" });
    assert.deepEqual(unpackGroups(packed), map);
    assert.equal(packGroups(undefined), null);
    assert.equal(unpackGroups(null), null);
    assert.equal(unpackGroups({ ids: ["a"], groups: 5 }), null);
});

test("detaching moves both devices' dots out of the result and leaves nothing behind", () => {
    const result = { field: { dots: [1] }, mobile: { field: { dots: [2] }, clusters: [] }, clusters: [] };
    detachVisitData(result, { desktop: { x: 0 }, mobile: undefined });
    assert.deepEqual(result.visitor_field, { desktop: { dots: [1] }, mobile: { dots: [2] } });
    assert.equal(result.field, undefined);
    assert.equal(result.mobile.field, undefined);
    assert.deepEqual(result.visit_groups.desktop, { ids: ["x"], groups: "0" });
    assert.equal(result.visit_groups.mobile, null);
});
