// Needs a throwaway MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const express = require("express");
const mongoose = require("mongoose");
const { Account, Session, PageDay } = require("../src/db/models");

const uri = process.env.TEST_MONGODB_URI;
const options = { skip: !uri && "set TEST_MONGODB_URI to run" };
const ORIGIN = "https://shop.example";
let server, url, sites = 0;

before(async () => {
    if (!uri) return;
    await mongoose.connect(uri, { dbName: `tracetray_test_collect_${process.pid}` });
    await Promise.all(Object.values(mongoose.models).map(model => model.syncIndexes()));
    const app = express();
    app.use("/collect", express.json({ type: () => true }));
    app.use(require("../src/routes/collect"));
    server = app.listen(0);
    url = `http://127.0.0.1:${server.address().port}/collect`;
});

after(async () => {
    if (!uri) return;
    server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

async function newSite() {
    const key = `k${++sites}`;
    const goal = { id: "g1", name: "Buy", type: "click", match: { text: "Buy" }, pages: [] };
    await Account.create({ site_key: key, clerk_user_id: key, email: "owner@shop.example", plan: "ultra",
        sites: [{ key, name: "Shop", domain: "shop.example", url: ORIGIN, goals: [goal] }] });
    return key;
}

async function send(key, batch, extra = {}) {
    const now = Date.now();
    const click = { type: "click", timestamp: now - 1000, x: 1, y: 1, target: { tag: "BUTTON", text: "Buy" } };
    const response = await fetch(url, {
        method: "POST", headers: { "content-type": "text/plain", origin: ORIGIN, "user-agent": "Mozilla/5.0 Chrome/130" },
        body: JSON.stringify({ key, session_id: "visit", batch, page: `${ORIGIN}/p/red`, start_time: now - 20000, sent_at: now, events: [click], ...extra })
    });
    return response.status;
}

function failOnce(t, model, method, when) {
    const real = model[method];
    let failed = false;
    t.mock.method(model, method, function (...args) {
        if (failed || !when(...args)) return real.apply(this, args);
        failed = true;
        return Promise.reject(new Error("database unavailable"));
    });
}

async function totals(key) {
    const rows = await PageDay.find({ site_key: key }).lean();
    return rows.reduce((sum, r) => ({ visits: sum.visits + r.sessions, clicks: sum.clicks + r.clicks, goal: sum.goal + (r.goals?.g1 || 0) }), { visits: 0, clicks: 0, goal: 0 });
}

test("a visit whose daily count failed is counted once when the batch is retried", options, async t => {
    const key = await newSite();
    failOnce(t, PageDay, "updateOne", (filter, update) => update.$inc?.clicks !== undefined);
    assert.equal(await send(key, 1), 500);
    assert.equal(await send(key, 1), 200);
    assert.equal(await send(key, 1), 200);
    assert.deepEqual(await totals(key), { visits: 1, clicks: 1, goal: 1 });
});

test("a goal whose daily count failed is counted when the batch is retried", options, async t => {
    const key = await newSite();
    failOnce(t, PageDay, "updateOne", (filter, update) => update.$inc?.["goals.g1"] !== undefined);
    assert.equal(await send(key, 1), 500);
    assert.equal(await send(key, 1), 200);
    assert.deepEqual(await totals(key), { visits: 1, clicks: 1, goal: 1 });
});

test("later batches add clicks without counting the visit again", options, async () => {
    const key = await newSite();
    await send(key, 1);
    await send(key, 2);
    await send(key, 2);
    assert.deepEqual(await totals(key), { visits: 1, clicks: 2, goal: 1 });
});

test("an older final batch arriving late doesn't shorten the visit", options, async () => {
    const key = await newSite();
    const now = Date.now();
    const final = (batch, at, duration) => send(key, batch, { end_time: at, visible_ms: duration, summary: { duration_ms: duration } });
    await send(key, 1);
    await final(3, now, 19000);
    await final(2, now - 15000, 4000);
    const visit = await Session.findOne({ site_key: key }).lean();
    assert.equal(visit.summary.duration_ms, 19000);
    assert.equal(visit.end_time, now);
});

test("a final batch that failed after saving still ends the visit when retried", options, async t => {
    const key = await newSite();
    const end = { end_time: Date.now(), summary: { duration_ms: 19000 } };
    failOnce(t, Session, "updateOne", (filter, update) => update.$set?.summary !== undefined && !update.$push);
    assert.equal(await send(key, 1, end), 500);
    assert.equal(await send(key, 1, end), 200);
    assert.equal((await Session.findOne({ site_key: key }).lean()).summary.duration_ms, 19000);
});
