// Needs a throwaway MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const mongoose = require("mongoose");
const { Account, Session, PageDay, AnalysisResult } = require("../src/db/models");
const { regroupSite, rebuildSite } = require("../src/lib/pageDays");
const { startRegroup, resumeRegroups } = require("../src/lib/regroup");
const { ruleChanges } = require("../src/lib/pageGroups");
const { usedBy, renameGroups, carryMainGoals } = require("../src/lib/pageReferences");

const uri = process.env.TEST_MONGODB_URI;
const options = { skip: !uri && "set TEST_MONGODB_URI to run" };
const ORIGIN = "https://shop.example";

before(async () => {
    if (!uri) return;
    await mongoose.connect(uri, { dbName: `tracetray_test_regroup_${process.pid}` });
    await Promise.all(Object.values(mongoose.models).map(model => model.syncIndexes()));
});

after(async () => {
    if (!uri) return;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const row = (site_key, page, path, day, sessions, goals) => ({ site_key, page: ORIGIN + page, path, day, sessions, desktop: sessions, clicks: 1, ...(goals ? { goals } : {}) });
const rows = async site_key => (await PageDay.find({ site_key }).lean())
    .map(r => [r.page.replace(ORIGIN, ""), r.path, r.day, r.sessions, r.goals?.g1 || 0, r.folded?.length || 0]).sort();

test("regrouping renames old daily rows, and merges rows that meet", options, async () => {
    await PageDay.create([
        row("merge", "/p/red", "/p/red", "2025-01-01", 40, { g1: 3 }),
        row("merge", "/p/:item", "/p/red", "2025-01-01", 2, { g1: 1 }),
        row("merge", "/p/blue", "/p/blue", "2025-01-02", 5)
    ]);
    await regroupSite("merge", ["/p/:item"]);
    await regroupSite("merge", ["/p/:item"]);
    assert.deepEqual(await rows("merge"), [["/p/:item", "/p/blue", "2025-01-02", 5, 0, 0], ["/p/:item", "/p/red", "2025-01-01", 42, 4, 0]]);
});

test("a regroup interrupted between merging and removing a row counts it once", options, async t => {
    await PageDay.create([row("cut", "/p/red", "/p/red", "2025-01-01", 40), row("cut", "/p/:item", "/p/red", "2025-01-01", 2)]);
    const real = PageDay.deleteOne;
    let failed = false;
    t.mock.method(PageDay, "deleteOne", function (...args) {
        if (failed) return real.apply(this, args);
        failed = true;
        return Promise.reject(new Error("database unavailable"));
    });
    await assert.rejects(regroupSite("cut", ["/p/:item"]));
    await regroupSite("cut", ["/p/:item"]);
    assert.deepEqual((await rows("cut")).map(r => r[3]), [42]);
});

test("a regroup that fails is kept and finished later", options, async t => {
    await Account.create({ site_key: "later", clerk_user_id: "later", email: "a@shop.example",
        sites: [{ key: "later", name: "Shop", page_groups: ["/p/:item"], regrouping_at: new Date() }] });
    await PageDay.create(row("later", "/p/red", "/p/red", "2025-01-01", 40));
    const update = t.mock.method(PageDay, "updateOne", () => Promise.reject(new Error("database unavailable")));
    await startRegroup("later", ["/p/:item"]);
    assert.ok((await Account.findOne({ site_key: "later" }).lean()).sites[0].regrouping_at);
    update.mock.restore();
    await resumeRegroups();
    assert.equal((await Account.findOne({ site_key: "later" }).lean()).sites[0].regrouping_at, undefined);
    assert.equal((await PageDay.findOne({ site_key: "later" }).lean()).page, `${ORIGIN}/p/:item`);
});

test("rebuilding recounts from visits and drops rows with none, keeping older history", options, async () => {
    const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
    for (const id of ["a", "b", "c"]) await Session.create({ site_key: "rebuild", session_id: id, page: `${ORIGIN}/p/red`, page_path: "/p/red", start_time: now - 3 * 86400000 + (id === "a" ? 0 : 2 * 86400000) });
    await PageDay.create([row("rebuild", "/p/red", "/p/red", "2025-01-01", 40), row("rebuild", "/gone", "/gone", today, 9)]);
    await rebuildSite("rebuild", []);
    const result = await rows("rebuild");
    assert.equal(result.find(r => r[2] === "2025-01-01")[3], 40);
    assert.equal(result.some(r => r[0] === "/gone"), false);
});

test("renaming a pattern takes goals, funnels and analyses with it, and removing a used one is noticed", options, async () => {
    const group = `${ORIGIN}/p/:item`, renamed = `${ORIGIN}/p/:product`;
    const site = {
        key: "names", goals: [{ id: "g1", name: "Buy", pages: [group], match: {} }], paths: [{ name: "Buying", steps: [group, `${ORIGIN}/cart`] }],
        main_goals: [{ page: group, goal: "g1" }], page_changes: [{ id: "c", page: group }]
    };
    await AnalysisResult.create({ site_key: "names", page: group });
    const changes = ruleChanges(["/p/:item"], ["/p/:product"]);
    assert.deepEqual([...changes.renamed], [["/p/:item", "/p/:product"]]);
    await renameGroups(site, changes.renamed);
    assert.deepEqual([site.goals[0].pages[0], site.paths[0].steps[0], site.main_goals[0].page, site.page_changes[0].page], Array(4).fill(renamed));
    assert.equal((await AnalysisResult.findOne({ site_key: "names" }).lean()).page, renamed);
    assert.equal(usedBy(site, ruleChanges(["/p/:product"], []).removed), 'the goal "Buy"');
    assert.equal(usedBy(site, ["/other/:x"]), null);
});

test("a main goal follows a page into its new group", () => {
    const site = { main_goals: [{ page: `${ORIGIN}/p/red`, goal: "g1" }] };
    carryMainGoals(site, ["/p/:item"]);
    assert.deepEqual(site.main_goals[1], { page: `${ORIGIN}/p/:item`, goal: "g1" });
});
