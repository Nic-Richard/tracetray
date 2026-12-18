const assert = require("node:assert/strict");
const { test } = require("node:test");
const { deadClick, strongestPattern } = require("../src/lib/worthALook");

test("a dead click is only a finding when enough visits hit it", () => {
    assert.equal(deadClick("/p", { dead: [{ picture: true, name: "photo", share: 0.03, rage_share: 0.5, visits: 40 }] }), null);
    const found = deadClick("/p", { dead: [{ picture: true, name: "photo", share: 0.11, rage_share: 0.4, visits: 60 }] });
    assert.match(found.headline, /11% click the photo, and nothing happens/);
    assert.match(found.detail, /40% of them click again/);
    assert.equal(deadClick("/p", null), null);
});

test("the strongest held pattern is picked and ones that didn't hold are ignored", () => {
    const result = { goal_patterns: { goal: "Cart", patterns: [
        { fact: "Came from Instagram", with: { visits: 80, reached: 40 }, without: { visits: 200, reached: 20 } },
        { fact: "Long visit", with: { visits: 90, reached: 60 }, without: { visits: 100, reached: 10 }, holds: false }
    ] } };
    const found = strongestPattern("/p", result);
    assert.match(found.headline, /Came from Instagram: 50% reach Cart, against 10% without it/);
    assert.equal(strongestPattern("/p", { goal_patterns: null }), null);
});
