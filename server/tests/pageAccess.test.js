const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createPageAccess } = require("../src/middleware/pageAccess");
const { createAccountClosing } = require("../src/middleware/accountClosing");

async function send(middleware, { path, query = {}, body = {} }) {
    let status = 200;
    const res = { once() {}, status(code) { status = code; return this; }, json() {} };
    await middleware({ path, query, body }, res, () => {});
    return status;
}
const guard = createPageAccess({
    userId: () => "user", accountOf: async () => ({}), siteOf: () => "tt_site",
    locked: async (account, siteKey, page) => page === "https://shop.example/locked"
});
const open = "https://shop.example/open", locked = "https://shop.example/locked";

test("page and site values are single strings", async () => {
    for (const page of [{ $ne: null }, { $regex: ".*" }, [open, locked], [open], 7, true]) {
        assert.equal(await send(guard, { path: "/api/pages/reset", body: { page } }), 400, JSON.stringify(page));
    }
    assert.equal(await send(guard, { path: "/API/Pages/Reset/", body: { page: { $ne: null } } }), 400);
    assert.equal(await send(guard, { path: "/api/stats", query: { page: [open, locked] } }), 400);
    assert.equal(await send(guard, { path: "/api/stats", query: { site_key: ["a", "b"] } }), 400);
    assert.equal(await send(guard, { path: "/api/pages/reset", body: { site_key: { $ne: null }, page: open } }), 400);
    assert.equal(await send(guard, { path: "/api/stats", query: { page: "x".repeat(2001) } }), 400);
});

test("every route given a locked page refuses it, whatever the casing", async () => {
    for (const path of ["/api/stats", "/api/attention-profile", "/api/page-shot", "/api/ux-trends", "/api/goal-rates", "/api/pages/members", "/API/stats", "/api/a-route-added-later"]) {
        assert.equal(await send(guard, { path, query: { page: locked } }), 403, path);
        assert.equal(await send(guard, { path, query: { page: open } }), 200, path);
    }
    assert.equal(await send(guard, { path: "/api/main-goal", body: { page: locked } }), 403);
    assert.equal(await send(guard, { path: "/api/main-goal", query: { page: open }, body: { page: locked } }), 403);
});

test("a locked page's history can still be cleared", async () => {
    assert.equal(await send(guard, { path: "/api/pages/reset", body: { page: locked } }), 200);
});

test("an account being deleted is refused whatever the casing", async () => {
    const closing = createAccountClosing({ userId: () => "user", requested: async () => true });
    assert.equal(await send(closing, { path: "/API/stats" }), 410);
    assert.equal(await send(closing, { path: "/API/Config" }), 200);
});
