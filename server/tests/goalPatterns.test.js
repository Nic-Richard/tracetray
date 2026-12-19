const assert = require("node:assert/strict");
const { test } = require("node:test");
const { patternsFor, goalTime } = require("../src/lib/goalPatterns");

const goal = { id: "cart", name: "Added to cart", type: "click", match: { text: "Add to cart" } };
const sections = [{ name: "Top", top: 0, bottom: 800 }, { name: "Reviews", top: 800, bottom: 1600 }, { name: "More", top: 1600, bottom: 2400 }];
const layout = { height: 2400, sections, elements: [{ tag: "BUTTON", text: "Add to cart", top: 1900 }, { tag: "BUTTON", text: "Size guide", top: 900 }], media: [] };

function generator(seed) {
    let a = seed;
    const random = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return { random, exponential: mean => -mean * Math.log(1 - random()) };
}

// Visits of varied patience. What a visit does and whether it reaches the goal are independent, unless `boost` makes
// the goal that many times likelier per second once the size guide has been opened, which 40% of visits do early.
function sessions(seed, count, boost = 1) {
    const { random, exponential } = generator(seed);
    return Array.from({ length: count }, (_, i) => {
        const patience = 6000 + exponential(25000);
        const guideAt = random() < 0.4 ? exponential(3000) : Infinity, reviewsAt = exponential(10000);
        let goalAt = exponential(60000);
        if (boost > 1 && goalAt > guideAt) goalAt = guideAt + exponential(60000 / boost);
        const reached = goalAt < patience;
        const end = reached ? goalAt + 500 : patience;
        const events = [{ type: "page_load", page_height: 2400, viewport_height: 800, timestamp: 0 }];
        if (reviewsAt < end) events.push({ type: "scroll", to: 800, timestamp: reviewsAt });
        if (guideAt < end) events.push({ type: "click", tag: "BUTTON", target: { tag: "BUTTON", text: "Size guide" }, timestamp: guideAt });
        if (reached) events.push({ type: "click", tag: "BUTTON", target: { tag: "BUTTON", text: "Add to cart" }, timestamp: goalAt });
        return { session_id: `s${seed}-${i}`, start_time: 0, end_time: end, referrer: random() < 0.3 ? "https://www.google.com/" : "", page_path: "/p", events, goal_hits: reached ? ["cart"] : [] };
    });
}

const runs = 120;

test("facts unrelated to the goal are reported in 7% of runs or fewer, however visits differ in length", () => {
    let false_findings = 0;
    for (let seed = 1; seed <= runs; seed++) {
        if (patternsFor(sessions(seed, 600), goal, layout, "https://shop.example").patterns.length) false_findings++;
    }
    assert.ok(false_findings / runs <= 0.07, `${false_findings} of ${runs} runs reported a fact`);
});

test("a fact that really raises the chance of the goal is found in 90% of runs or more", () => {
    let found = 0;
    for (let seed = 1; seed <= runs; seed++) {
        if (patternsFor(sessions(seed + 1000, 600, 4), goal, layout, "https://shop.example").patterns.some(p => p.fact === "Clicked “Size guide”")) found++;
    }
    assert.ok(found / runs >= 0.9, `found in ${found} of ${runs} runs`);
});

test("early signs show on 30% of pages with nothing going on or fewer, and never repeat a confirmed fact", () => {
    let shown = 0;
    for (let seed = 1; seed <= runs; seed++) {
        const found = patternsFor(sessions(seed + 3000, 150), goal, layout, "https://shop.example");
        if (found.early.length) shown++;
        for (const sign of found.early) {
            assert.ok(!found.patterns.some(p => p.fact === sign.fact));
        }
    }
    assert.ok(shown / runs <= 0.3, `${shown} of ${runs} pages showed an early sign`);
});

test("early signs catch a real cause on pages too small to confirm it", () => {
    let confirmed = 0, either = 0;
    for (let seed = 1; seed <= runs; seed++) {
        const found = patternsFor(sessions(seed + 4000, 300, 2), goal, layout, "https://shop.example");
        const sure = found.patterns.some(p => p.fact === "Clicked “Size guide”");
        const early = found.early.some(p => p.fact === "Clicked “Size guide”");
        if (sure) confirmed++;
        if (sure || early) either++;
    }
    assert.ok(either - confirmed >= runs * 0.1, `confirmed in ${confirmed} runs, confirmed or early in ${either} of ${runs}`);
});

test("a page with too few visits to compare has no early signs", () => {
    assert.deepEqual(patternsFor(sessions(5, 15), goal, layout, "https://shop.example").early, []);
});

test("an attention goal is reached when its time and depth are first both met, not when the visit ends", () => {
    const visit = { start_time: 1000, end_time: 91000, device_type: "desktop", events: [
        { type: "scroll", timestamp: 9000, scroll_depth: 0.9 },
        { type: "hidden", timestamp: 11000 }, { type: "shown", timestamp: 31000 }
    ] };
    const at = match => goalTime(visit, { type: "attention", match });
    assert.equal(at({ kind: "end", seconds: 5, depth: 0.8 }), 8000);
    assert.equal(at({ kind: "end", seconds: 15, depth: 0.8 }), 35000);
    assert.equal(at({ kind: "engaged", seconds: 20 }), 40000);
    assert.equal(at({ kind: "section", seconds: 0, depths: { desktop: 0.95 } }), 90000);
});
