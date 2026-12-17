const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildView, within, countsOnly, daysShown } = require("../src/lib/planView");
const { runTool } = require("../src/lib/askAnalytics");
const siteData = require("../src/lib/siteData");

const now = Date.parse("2026-12-17T15:00:00Z"), since = Date.parse("2026-11-18T00:00:00Z");
const free = buildView({ historyDays: 30, hidden: ["https://shop.example/locked"], now });

test("thirty days of history is today and the 29 days before it", () => {
    assert.equal(free.since, since);
    assert.equal(free.sinceDay, "2026-11-18");
});

test("site-wide detail leaves locked pages out, and counts don't", () => {
    assert.deepEqual(within({ site_key: "a" }, free).$and, [{ start_time: { $gte: since } }, { page: { $nin: free.hidden } }]);
    assert.deepEqual(within({ site_key: "a", page: "https://shop.example/" }, free).$and, [{ start_time: { $gte: since } }]);
    assert.deepEqual(within({ site_key: "a" }, countsOnly(free)).$and, [{ start_time: { $gte: since } }]);
    const filter = { site_key: "a" };
    assert.equal(within(filter, buildView({ now })), filter);
});

test("longer ranges are cut to the plan", () => {
    assert.equal(daysShown(90, free), 30);
    assert.equal(daysShown(null, free), 30);
    assert.equal(daysShown(7, free), 7);
    assert.equal(daysShown(90, buildView({ now })), 90);
});

test("Ask can't read past the plan either", async t => {
    let options;
    t.mock.method(siteData, "getTimeseries", async (siteKey, given) => { options = given; return {}; });
    await runTool("tt_mine", "get_traffic_trend", { days: 90 }, { view: free });
    assert.equal(options.days, 30);
    await assert.rejects(runTool("tt_mine", "get_overview", { page: "https://shop.example/locked" }, { view: free }), /locked/);
});
