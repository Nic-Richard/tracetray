// Needs a throwaway MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");
const { Session, PageDay } = require("../src/db/models");
const { backfillGoal } = require("../src/lib/goalHits");

const uri = process.env.TEST_MONGODB_URI;
const options = { skip: !uri && "set TEST_MONGODB_URI to run" };
const ORIGIN = "https://shop.example";
const DAY_MS = 24 * 60 * 60 * 1000;
const day = ms => new Date(ms).toISOString().slice(0, 10);

before(async () => {
    if (!uri) return;
    await mongoose.connect(uri, { dbName: `tracetray_test_goals_${process.pid}` });
});

after(async () => {
    if (!uri) return;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

// Two visits already counted as reaching the goal, neither with events left to check again, and an older day
// whose visits have been deleted.
async function history(siteKey) {
    const now = Date.now(), old = day(now - 500 * DAY_MS);
    for (const path of ["/a", "/b"]) {
        await Session.create({ site_key: siteKey, session_id: path, page: ORIGIN + path, page_path: path, start_time: now, goal_hits: ["g1"] });
        await PageDay.create({ site_key: siteKey, page: ORIGIN + path, path, day: day(now), sessions: 1, goals: { g1: 1 } });
    }
    await PageDay.create({ site_key: siteKey, page: `${ORIGIN}/a`, path: "/a", day: old, sessions: 9, goals: { g1: 4 } });
    return async () => ({
        visits: await Session.countDocuments({ site_key: siteKey, goal_hits: "g1" }),
        counted: (await PageDay.find({ site_key: siteKey }).lean()).reduce((sum, r) => sum + (r.goals?.g1 || 0), 0)
    });
}

const goal = extra => ({ id: "g1", type: "click", match: { text: "Buy" }, pages: [], ...extra });

test("checking a goal again keeps what can't be re-checked", options, async () => {
    const read = await history("kept");
    await backfillGoal("kept", goal());
    assert.deepEqual(await read(), { visits: 2, counted: 6 });
});

test("narrowing a goal's pages drops only the other pages", options, async () => {
    const read = await history("narrowed");
    await backfillGoal("narrowed", goal({ pages: [`${ORIGIN}/a`] }));
    assert.deepEqual(await read(), { visits: 1, counted: 5 });
});

test("changing what counts starts the goal again", options, async () => {
    const read = await history("changed");
    await backfillGoal("changed", goal({ match: { text: "Pay" }, backfill_reset: true }));
    assert.deepEqual(await read(), { visits: 0, counted: 0 });
});
