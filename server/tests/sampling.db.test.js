// Needs a throwaway MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");
const { PageDay } = require("../src/db/models");
const { detailRate, inSample } = require("../src/lib/sampling");

const uri = process.env.TEST_MONGODB_URI;
const options = { skip: !uri && "set TEST_MONGODB_URI to run" };
const DAY_MS = 86400000, PAGE = "https://shop.example/p";

before(async () => {
    if (!uri) return;
    await mongoose.connect(uri, { dbName: `tracetray_test_sampling_${process.pid}` });
});

after(async () => {
    if (!uri) return;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

test("detailed visits stay within a narrow range each week while traffic grows steadily", options, async t => {
    const account = { _id: "growing", site_key: "growing", sites: [{ key: "growing" }] };
    const start = Date.parse("2026-01-01T12:00:00Z");
    // 30 days of history, then 90 days growing in a straight line from about 2,000 visits a month to 30,000.
    const visitsOn = day => Math.round(day < 0 ? 67 : 67 + (1000 - 67) * day / 89);
    const weeks = [];
    let now = start;
    t.mock.method(Date, "now", () => now);
    for (let day = -30; day < 90; day++) {
        now = start + day * DAY_MS;
        await PageDay.collection.insertOne({ site_key: "growing", page: PAGE, path: "/p", day: new Date(now).toISOString().slice(0, 10), sessions: visitsOn(day) });
        if (day < 0) continue;
        const rate = await detailRate(account, "growing", PAGE, now);
        const week = weeks[Math.floor(day / 7)] ||= { visits: 0, kept: 0 };
        for (let i = 0; i < visitsOn(day); i++) {
            week.visits++;
            if (inSample(`${day}-${i}`, rate)) week.kept++;
        }
    }
    const full = weeks.slice(0, 12);
    t.diagnostic(full.map(w => `${w.kept}/${w.visits}`).join(" "));
    assert.ok(full.at(-1).visits > 8 * full[0].visits);
    for (const { kept } of full) assert.ok(kept >= 200 && kept <= 500, `${kept} kept in a week`);
});
