const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildTrace, changeWindows } = require("../src/lib/trace");

const START = Date.parse("2026-11-02T10:00:00Z");
const shot = { page_height: 4000, layout: {
    sections: [{ name: "Product", top: 0, bottom: 2000 }, { name: "Reviews", top: 2000, bottom: 4000 }],
    elements: [{ tag: "BUTTON", id: null, text: "Add to cart", href: null, top: 480, left: 10, width: 120, height: 40 }]
} };
const goal = { id: "g1", name: "Added to cart", type: "click", match: { text: "Add to cart" } };

function visit({ seconds = 20, scroll = null, buy = null, reached = buy !== null, end = "number" } = {}) {
    const events = [{ type: "page_load", timestamp: START, page_height: 4000, viewport_height: 800 }];
    if (scroll) events.push({ type: "scroll", timestamp: START + scroll[0] * 1000, to: scroll[1] });
    if (buy !== null) events.push({ type: "click", timestamp: START + buy * 1000, target: { tag: "BUTTON", text: "Add to cart", href: null } });
    const until = START + seconds * 1000;
    return { start_time: START, end_time: end === "iso" ? new Date(until).toISOString() : until, events, goal_hits: reached ? ["g1"] : [] };
}
const many = (n, options) => Array.from({ length: n }, () => visit(options));

test("time after the goal doesn't count towards either side", () => {
    const trace = buildTrace({ shot, goal, sessions: [...many(40, { buy: 7, scroll: [9, 3000] }), ...many(40, { scroll: [3, 3000] })] });
    assert.deepEqual(trace.goal.reached.here.slice(0, 6), [40, 40, 40, 40, 0, 0]);
    assert.equal(trace.goal.reached.mid[3], 0.1);
    assert.equal(trace.goal.reached.mid[4], null);
    assert.equal(trace.goal.missed.mid[6], 0.85);
    assert.equal(trace.goal.button, 0.125);
    assert.equal(trace.goal.decide.counts[1], 40);
});

test("small cells and thin medians stay empty", () => {
    const trace = buildTrace({ shot, sessions: [...many(25, { seconds: 10 }), ...many(9, { seconds: 10, scroll: [1, 3000] })] });
    for (let i = 2; i < trace.all.cells.length; i += 3) assert.ok(trace.all.cells[i] >= trace.floor);
    assert.notEqual(trace.all.mid[1], null);
    assert.equal(trace.all.mid[6], null);
    assert.equal(buildTrace({ shot, sessions: many(29) }), null);
});

test("an end time saved as text still counts", () => {
    assert.equal(buildTrace({ shot, sessions: many(30, { end: "iso" }) }).all.here[10], 30);
});

test("a reached visit with no stored moment is left out of both sides", () => {
    const trace = buildTrace({ shot, goal, sessions: [...many(30, { buy: 5 }), ...many(30), ...many(12, { reached: true })] });
    assert.equal(trace.all.visits, 72);
    assert.equal(trace.goal.reached.visits, 30);
    assert.equal(trace.goal.missed.visits, 30);
});

test("a page goal counts the whole visit and has no moment", () => {
    const pageGoal = { id: "g1", name: "Cart", type: "page", match: { page: "/cart" } };
    const trace = buildTrace({ shot, goal: pageGoal, sessions: [...many(30, { reached: true }), ...many(30)] });
    assert.equal(trace.goal.reached.here[10], 30);
    assert.equal(trace.goal.decide, null);
});

test("an attention goal isn't split on time", () => {
    const attention = { id: "g1", name: "Read it", type: "attention", match: { kind: "end" } };
    assert.equal(buildTrace({ shot, goal: attention, sessions: [...many(40, { reached: true }), ...many(40)] }).goal, null);
});

test("chance from here needs 400 visits and 20 in a cell", () => {
    const buyers = many(150, { buy: 9 }), rest = many(250, { scroll: [3, 3000] });
    assert.equal(buildTrace({ shot, goal, sessions: [...buyers, ...rest.slice(1)] }).goal.chance, null);
    const { chance } = buildTrace({ shot, goal, sessions: [...buyers, ...rest] }).goal;
    assert.deepEqual(chance[0], [[400, 150], null]);
    assert.deepEqual(chance[2], [[150, 150], [250, 0]]);
    assert.deepEqual(chance[5], [null, [250, 0]]);
});

test("a change needs 14 full days after it and leaves out its own day", () => {
    const changes = [{ page: "/p", day: "2026-11-01", note: "Size guide" }, { page: "/p", day: "2026-12-10" }, { page: "/other", day: "2026-11-20" }];
    const found = changeWindows(changes, "/p", Date.parse("2026-12-17T12:00:00Z"));
    assert.equal(found.day, "2026-11-01");
    assert.deepEqual(found.before, [Date.parse("2026-10-18T00:00:00Z"), Date.parse("2026-11-01T00:00:00Z")]);
    assert.deepEqual(found.after, [Date.parse("2026-11-02T00:00:00Z"), Date.parse("2026-11-16T00:00:00Z")]);
    assert.equal(changeWindows(changes, "/p", Date.parse("2026-11-15T23:00:00Z")), null);
});

test("a group's trace and route use only the visits the analysis put in that group", async () => {
    const Module = require("node:module");
    const real = Module._load;
    const sessions = [
        ...many(40, { scroll: [3, 3000] }).map((s, i) => ({ ...s, session_id: `deep${i}` })),
        ...many(40, { seconds: 20 }).map((s, i) => ({ ...s, session_id: `top${i}` }))
    ];
    const chain = rows => ({ sort: () => ({ limit: () => ({ lean: async () => rows }) }) });
    const stubs = {
        "../db/models": { Session: { find: () => chain(sessions) }, PageShot: { findOne: () => ({ lean: async () => shot }) } },
        "./siteData": { latestVisitData: async () => ({ visit_groups: { desktop: { ids: sessions.map(s => s.session_id), groups: sessions.map(s => (s.session_id.startsWith("deep") ? "0" : "1")).join("") } } }) },
        "./goalHits": { mainGoalFor: async () => null }
    };
    Module._load = function (request, parent, ...rest) { return parent?.filename?.endsWith("lib/trace.js") && stubs[request] ? stubs[request] : real.call(this, request, parent, ...rest); };
    const path = require.resolve("../src/lib/trace");
    delete require.cache[path];
    try {
        const { pageTrace, groupRoutes } = require("../src/lib/trace");
        const site = { key: "k", page_changes: [] };
        const deep = await pageTrace(site, "/p", "desktop", { group: 0 });
        assert.equal(deep.all.visits, 40);
        assert.equal(deep.all.mid[3], 0.85);
        const routes = await groupRoutes(site, "/p", "desktop");
        assert.equal(routes.groups["1"][3], 0.1);
        assert.equal(routes.groups["0"][3], 0.85);
        assert.equal(routes.all[3] > 0.1 && routes.all[3] < 0.85, true);
    } finally {
        Module._load = real;
        delete require.cache[path];
    }
});
