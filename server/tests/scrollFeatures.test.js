const assert = require("node:assert/strict");
const { test } = require("node:test");
const scrollFeatures = require("../../analysis/featureModules/scrollFeatures");

const depth = events => scrollFeatures({ events }).scroll_depth_reached;

test("a page left before it could be measured has no depth, not a depth of zero", () => {
    assert.equal(depth([{ type: "page_load", measured: false, scroll_depth: 1 }]), null);
    assert.equal(depth([{ type: "page_load", measured: true, scroll_depth: 1 }]), 1);
    assert.equal(depth([{ type: "scroll", scroll_depth: 0.4, delta: 100, timestamp: 1 }]), 0.4);
});
