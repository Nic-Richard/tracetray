const assert = require("node:assert/strict");
const { test } = require("node:test");
const { flowTally } = require("../src/lib/siteData");

test("the flow folds pages beyond the busiest eight into Other and counts every journey once", () => {
    const tally = flowTally();
    for (let i = 0; i < 20; i++) tally.add(["/", "/shop"]);
    for (let i = 0; i < 10; i++) tally.add(["/", "/shop", "/cart"]);
    for (let n = 0; n < 12; n++) tally.add(["/", `/rare-${n}`]);
    const flow = tally.result();
    assert.equal(flow.total, 42);
    assert.equal(flow.covered, 42);
    assert.equal(flow.routes.reduce((sum, r) => sum + r.n, 0), 42);
    assert.deepEqual(flow.routes[0], { steps: ["/", "/shop"], n: 20 });
    const other = flow.routes.find(r => r.steps[1] === null);
    assert.ok(other && other.n >= 4, "rare pages share one Other route");
});

test("a journey keeps at most five steps", () => {
    const tally = flowTally();
    tally.add(["/a", "/b", "/c", "/d", "/e", "/f", "/g"]);
    assert.equal(tally.result().routes[0].steps.length, 5);
});

test("a quiet site gives an empty flow", () => {
    assert.deepEqual(flowTally().result(), { total: 0, covered: 0, routes: [] });
});
