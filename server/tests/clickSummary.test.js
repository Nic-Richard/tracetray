const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mergeByLabel } = require("../src/lib/clickSummary");

test("a group's copies of one link become one row that a goal can match by label", () => {
    const rows = mergeByLabel([
        { text: "Size guide", tag: "A", href: "/products/tent", id: null, count: 9 },
        { text: "Size guide", tag: "A", href: "/products/pack", id: null, count: 4 },
        { text: "Shop", tag: "A", href: "/shop", id: "nav", count: 3 },
        { text: "Size guide", tag: "BUTTON", href: null, id: null, count: 2 }
    ]);
    assert.deepEqual(rows, [
        { text: "Size guide", tag: "A", href: null, id: null, count: 13, destinations: 2 },
        { text: "Shop", tag: "A", href: "/shop", id: "nav", count: 3 },
        { text: "Size guide", tag: "BUTTON", href: null, id: null, count: 2 }
    ]);
});
