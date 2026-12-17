const assert = require("node:assert/strict");
const { test } = require("node:test");
const { closedVisit } = require("../src/jobs/sessionCleanup");
const { withNumericEnd, screenClock } = require("../src/lib/visitTimes");
const { sourceName } = require("../src/lib/sources");
const { attentionHits } = require("../src/lib/goals");
const basicFeatures = require("../../analysis/featureModules/basicFeatures");

const start = Date.UTC(2026, 11, 1, 12);

test("a visit the cleanup job closes measures the same as one that ended normally", () => {
    const events = [{ type: "click", timestamp: start + 8000 }, { type: "scroll", timestamp: start + 15000 }];
    const closed = closedVisit({ start_time: start, updated_at: start + 16000, events });
    assert.equal(closed.end_time, start + 15000);
    assert.deepEqual(basicFeatures({ start_time: start, events, end_time: closed.end_time }), basicFeatures({ start_time: start, events, end_time: start + 15000 }));
});

test("closing keeps what an earlier final already counted", () => {
    const closed = closedVisit({ start_time: start, updated_at: start + 60000, summary: { duration_ms: 9000, mouse_moves: 40, clicks: 1 }, events: [{ type: "click", timestamp: start + 50000 }] });
    assert.equal(closed.summary.mouse_moves, 40);
    assert.equal(closed.summary.clicks, 1);
    assert.equal(closed.end_time, start + 50000);
});

test("a visit with no stored events still closes", () => {
    const closed = closedVisit({ start_time: start, updated_at: start + 7000, events: [] });
    assert.equal(closed.end_time, start + 7000);
    assert.equal(closed.summary.duration_ms, 7000);
});

test("end times saved as text read as numbers", () => {
    assert.equal(withNumericEnd({ end_time: new Date(start).toISOString() }).end_time, start);
    assert.equal(withNumericEnd({ end_time: start }).end_time, start);
    assert.equal(withNumericEnd({ end_time: null }).end_time, null);
});

test("sources are named by their domain, not by letters inside it", () => {
    const name = host => sourceName(`https://${host}/`, "https://shop.example");
    for (const [host, expected] of [["www.dropbox.com", "dropbox.com"], ["netflix.com", "netflix.com"], ["box.com", "box.com"], ["plumbing.com", "plumbing.com"], ["microsoft.co", "microsoft.co"],
        ["mail.google.com", "an email"], ["outlook.live.com", "an email"], ["mail.yahoo.com", "an email"], ["www.google.co.uk", "Google"], ["google.com", "Google"], ["docs.google.com", "Google"],
        ["x.com", "X"], ["t.co", "X"], ["mobile.twitter.com", "X"], ["l.facebook.com", "Facebook"], ["fb.me", "Facebook"], ["l.instagram.com", "Instagram"], ["old.reddit.com", "Reddit"],
        ["duckduckgo.com", "a search engine"], ["www.bing.com", "a search engine"], ["m.youtube.com", "YouTube"], ["ca.pinterest.com", "Pinterest"], ["pinterest.co.uk", "Pinterest"]]) assert.equal(name(host), expected, host);
});

test("a visit left after coming back keeps all its time on screen, without the time away", () => {
    const closed = closedVisit({ start_time: start, updated_at: start + 90000, visible_ms: 25000, summary: { duration_ms: 9000 }, events: [{ type: "click", timestamp: start + 89000 }] });
    assert.equal(closed.summary.duration_ms, 25000);
});

test("a tab that was never looked at can't meet a reading goal", () => {
    const goal = { id: "g", type: "attention", match: { kind: "engaged", seconds: 20 } };
    const visit = { start_time: start, end_time: start + 600000, device_type: "desktop", summary: { duration_ms: 0, scrolls: 1 } };
    assert.equal(attentionHits([goal], { ...visit, visible_ms: 0 }).length, 0);
    assert.equal(attentionHits([goal], visit).length, 1, "visits from before this was recorded keep wall time");
});

test("time away is right when batches arrive out of order, and cheap with thousands of toggles", () => {
    const toggle = (type, at) => ({ type, timestamp: start + at });
    const clock = screenClock({ start_time: start, events: [toggle("shown", 20000), toggle("hidden", 10000), toggle("hidden", 50000)] });
    assert.deepEqual([5000, 15000, 30000, 60000].map(at => clock(start + at)), [5000, 10000, 20000, 40000]);

    const events = Array.from({ length: 30000 }, (_, i) => toggle(i % 2 ? "shown" : "hidden", i));
    const began = performance.now(), busy = screenClock({ start_time: start, events });
    for (let i = 0; i < 30000; i++) busy(start + i);
    assert.ok(performance.now() - began < 500);
});

test("movements before the page's height settles still land on the page", () => {
    const depths = require("../../analysis/featureModules/pagePosition")([
        { type: "mousemove", timestamp: start, x: 1, y: 100, py: 100 }, { type: "page_load", timestamp: start + 2000, page_height: 5000, measured: true }]);
    assert.equal(depths[0].depth, 0.02);
});
