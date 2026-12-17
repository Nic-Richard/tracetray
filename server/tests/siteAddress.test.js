const assert = require("node:assert/strict");
const { test } = require("node:test");
const { siteDomain, siteHome, onSite, offSite } = require("../src/lib/siteAddress");
const { normalizeTrackingDomain, cleanSummary, inVisitRange } = require("../src/lib/tracking");
const { cleanEvent } = require("../src/lib/privacy");

test("pictures open the site's exact host and nothing beside it", () => {
    const home = siteHome({ url: "https://shop.example", domain: "shop.example" });
    for (const ok of ["https://shop.example/p", "https://www.shop.example/", "http://shop.example/"]) assert.equal(onSite(ok, home), true, ok);
    for (const bad of ["https://any.shop.example/", "https://shop.example:5107/", "https://shop.example.evil.test/", "https://shop.example@evil.test/", "https://user@shop.example/", "http://127.0.0.1/", "file:///etc/passwd", "not a url"]) assert.equal(onSite(bad, home), false, bad);
    assert.equal(onSite("https://shop.example/", null), false);
});

test("stores on a shared host are different sites", () => {
    for (const host of ["myshopify.com", "github.io", "vercel.app"]) assert.notEqual(normalizeTrackingDomain(`https://evil.${host}`), normalizeTrackingDomain(`https://shop.${host}`), host);
    assert.equal(normalizeTrackingDomain("https://app.shop.example"), "shop.example");
    assert.equal(normalizeTrackingDomain("https://www.shop.co.uk"), "shop.co.uk");
});

test("a site saved with only its shared host collects for its own store", () => {
    const site = { url: "https://shop.myshopify.com", domain: "myshopify.com" };
    assert.equal(siteDomain(site), normalizeTrackingDomain("https://shop.myshopify.com/p"));
    assert.equal(onSite("https://shop.myshopify.com/p", siteHome(site)), true);
    assert.equal(onSite("https://evil.myshopify.com/p", siteHome(site)), false);
    assert.equal(siteHome({ url: null, domain: "myshopify.com" }), null);
});

test("an address the owner typed decides who can claim the key", () => {
    assert.equal(siteDomain({ url: "shop.example", domain: null }), "shop.example");
    assert.equal(siteDomain({ url: "My shop", domain: null }), null);
});

test("absurd summaries are cut down", () => {
    const out = cleanSummary({ duration_ms: 1e308, clicks: "Infinity", taps: 1e12 }, 60000);
    assert.deepEqual([out.duration_ms, out.clicks, out.taps], [60000, 0, 50000]);
    assert.equal(cleanSummary({ duration_ms: 1e15 }).duration_ms, 24 * 60 * 60 * 1000);
});

test("absurd event values aren't stored", () => {
    const now = Date.now();
    assert.deepEqual(cleanEvent({ type: "scroll", timestamp: now, to: 1e300, page_height: 0, scroll_depth: 4, duration: -5, from: 40 }), { type: "scroll", timestamp: now, from: 40 });
    assert.equal(inVisitRange(1e15, now), false);
    assert.equal(inVisitRange(undefined, now), false);
});

test("a subdomain's saved picture is kept, and another site's isn't", () => {
    const home = siteHome({ url: "https://example.com", domain: "example.com" });
    assert.equal(offSite("https://blog.example.com/post", home), false);
    for (const bad of ["https://evil.test/", "https://example.com:5107/", "not a url"]) assert.equal(offSite(bad, home), true, bad);
});
