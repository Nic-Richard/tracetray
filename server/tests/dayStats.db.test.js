// Needs a throwaway MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");
const { Session, DayCount } = require("../src/db/models");
const { readyDays, savedRead, forgetDays, lateVisit } = require("../src/lib/dayStats");
const { getSessionCounts, getPages, getPagesDaily, getTimeseries, getJourney, getFlow } = require("../src/lib/siteData");
const { pathFunnel, forgetFunnel } = require("../src/lib/paths");

const uri = process.env.TEST_MONGODB_URI;
const options = { skip: !uri && "set TEST_MONGODB_URI to run" };
const DAY_MS = 86400000, HOUR_MS = 3600000;
const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
const noon = ago => today - ago * DAY_MS + 12 * HOUR_MS;

before(async () => {
    if (!uri) return;
    await mongoose.connect(uri, { dbName: `tracetray_test_days_${process.pid}` });
    await Promise.all(Object.values(mongoose.models).map(model => model.syncIndexes()));
});

after(async () => {
    if (!uri) return;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

let made = 0;
const visit = (site_key, ago, { page = "/a", device = "desktop", moves = 5, open = false, duration = 20000 } = {}) => Session.collection.insertOne({
    site_key, session_id: `v${++made}`, page, device_type: device, start_time: noon(ago),
    ...(open ? {} : { end_time: noon(ago) + duration }),
    summary: { mouse_moves: moves, scrolls: 0, taps: 0, clicks: 1, duration_ms: duration }
});

test("saved totals match the visits, for counts, pages and charts", options, async () => {
    await visit("match", 0);
    await visit("match", 1, { device: "mobile" });
    await visit("match", 1, { moves: 0 });
    await visit("match", 2, { page: "/b" });
    await visit("match", 40, { page: "/b", device: "mobile" });
    await visit("match", 0, { open: true });
    await visit("other", 0);

    assert.deepEqual(await getSessionCounts("match", "all"), { total: 5, analysable: 4, desktop: 2, mobile: 2, siteAnalysable: 4 });
    assert.deepEqual(await getSessionCounts("match", "/b"), { total: 2, analysable: 2, desktop: 1, mobile: 1, siteAnalysable: 4 });
    assert.equal((await getSessionCounts("match", "all", { since: today - 29 * DAY_MS, hidden: [] })).total, 4);
    assert.deepEqual((await getPages("match", { days: 7 })).map(p => [p.page, p.sessions, p.analysable, p.last_seen]), [["/a", 3, 2, noon(0)], ["/b", 1, 2, noon(2)]]);
    const daily = await getPagesDaily("match", { days: 3 });
    assert.deepEqual([daily("/a").desktop, daily("/a").mobile, daily("/b").desktop], [[0, 1, 1], [0, 1, 0], [1, 0, 0]]);
    const chart = await getTimeseries("match", { days: 3 });
    assert.deepEqual(chart.series.map(d => [d.desktop, d.mobile]), [[1, 0], [1, 1], [1, 0]]);
    assert.equal(chart.total_sessions, 4);
});

test("today is counted again, and a count made while a day was running isn't its last", options, async () => {
    await visit("live", 0);
    assert.equal((await getSessionCounts("live", "all")).total, 1);
    await visit("live", 0);
    await visit("live", 0);
    assert.equal((await getSessionCounts("live", "all")).total, 3);

    await visit("live", 3);
    assert.equal((await getSessionCounts("live", "all")).total, 4);
    await DayCount.updateMany({ site_key: "live" }, { $set: { counted_at: noon(3), took_ms: 0 } });
    await visit("live", 3);
    assert.equal((await getSessionCounts("live", "all")).total, 5);
});

test("a finished day is left alone until its second look, or until it's forgotten", options, async () => {
    await visit("late", 3);
    await getSessionCounts("late", "all");
    await DayCount.updateMany({ site_key: "late" }, { $set: { counted_at: today - 3 * DAY_MS + DAY_MS + 2 * HOUR_MS } });
    await visit("late", 3);
    assert.equal((await getSessionCounts("late", "all")).total, 1);
    await readyDays("late", { settle: true });
    assert.equal((await getSessionCounts("late", "all")).total, 2);

    await Session.deleteMany({ site_key: "late" });
    await visit("late", 3);
    await forgetDays("late");
    assert.equal((await getSessionCounts("late", "all")).total, 1);
});

test("a late write to a finished day gets that day counted again", options, async () => {
    await visit("behind", 5);
    assert.equal((await getSessionCounts("behind", "all")).total, 1);
    await visit("behind", 5);
    await lateVisit("behind", noon(5));
    assert.equal((await getSessionCounts("behind", "all")).total, 2);
});

test("journeys, flow and funnels come from the saved days and still add up", options, async () => {
    const step = (ago, visitor, page, minutes) => Session.collection.insertOne({
        site_key: "routes", session_id: `r${++made}`, visitor_id: visitor, page: `https://shop.example${page}`, device_type: "desktop",
        start_time: noon(ago) + minutes * 60000, end_time: noon(ago) + minutes * 60000 + 30000, summary: {}
    });
    await step(1, "a", "/", 0);
    await step(1, "a", "/cart", 1);
    await step(1, "a", "/", 90);
    await step(2, "b", "/", 0);
    await step(2, "b", "/cart", 1);
    const day = ago => new Date(today - ago * DAY_MS).toISOString().slice(0, 10);
    const steps = ["https://shop.example/", "https://shop.example/cart"];

    const journey = await getJourney("routes");
    assert.deepEqual([journey.total_visitors, journey.multi_page_visitors], [3, 2]);
    assert.deepEqual(journey.top_entries, [{ page: steps[0], count: 3 }]);
    const flow = await getFlow("routes", { from: day(29), to: day(0) });
    assert.deepEqual(flow.routes.map(r => [r.steps.length, r.n]), [[2, 2], [1, 1]]);
    assert.deepEqual((await pathFunnel("routes", steps)).steps.map(s => s.all), [3, 2]);

    await step(0, "c", "/", 0);
    assert.equal((await getJourney("routes")).total_visitors, 4);
    assert.deepEqual((await pathFunnel("routes", steps)).steps.map(s => s.all), [4, 2]);
    await forgetFunnel("routes", steps);
    assert.equal(await DayCount.countDocuments({ site_key: "routes", kind: /^funnel:/ }), 0);
});

test("a slow screen shows its last result while a new one is made, and a quick one stays live", options, async () => {
    let loads = 0;
    const read = (now, slowMs = 0) => savedRead("shown", "worth", async () => ++loads, { now, slowMs });
    const settled = () => new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(await read(1000), 1);
    assert.equal(await read(2000), 1);
    assert.equal(await read(1000 + 6 * 60000), 1);
    await settled();
    assert.equal(await read(1000 + 7 * 60000), 2);
    assert.equal(await read(1000 + 2 * DAY_MS), 3);
    assert.equal(await read(1000 + 2 * DAY_MS, 60000), 4);
    await forgetDays("shown");
    assert.equal(await read(1000 + 2 * DAY_MS), 5);
});
