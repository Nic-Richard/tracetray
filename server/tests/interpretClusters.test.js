const assert = require("node:assert/strict");
const { test } = require("node:test");
const { interpretClusters, guessPageType, ARCHETYPES } = require("../src/lib/interpretClusters");

const cluster = (id, n, feature_means) => ({ id, n, feature_means });
const significant = (...features) => features.map(feature => ({ feature, significant: "yes" }));

const readerAndScanner = {
    session_count: 120,
    clusters: [
        cluster(0, 70, { pause_rate: 0.9, avg_cursor_velocity: 0.3, click_rate: 0.02, top_zone_ratio: 0.3, scroll_depth_reached: 0.7, spatial_entropy: 1.2 }),
        cluster(1, 50, { pause_rate: 0.2, avg_cursor_velocity: 1.2, click_rate: 0.02, top_zone_ratio: 0.75, scroll_depth_reached: 0.2, spatial_entropy: 1.2 }),
    ],
    kruskal_wallis: significant("pause_rate", "avg_cursor_velocity", "top_zone_ratio", "scroll_depth_reached"),
};

test("clear behaviour gets the matching archetype, with the numbers behind it", () => {
    const result = interpretClusters({ desktop: readerAndScanner, pageUrl: "https://example.com/" });
    assert.equal(result.cluster_stories[0].headline, "Slow deep scrollers");
    assert.match(result.cluster_stories[1].headline, /Content skimmers|Headliners/);
    assert.match(result.cluster_stories[0].body, /^They .*pause about 48% more often than average\./);
    assert.equal(result.page_type, "Homepage");
    assert.match(result.site_summary, /^58% of desktop visitors are slow deep scrollers\./);
    assert.deepEqual(result.top_suggestions, [], "no goal, so nothing to measure a suggestion against");
});

test("the same data always gets the same names", () => {
    const a = interpretClusters({ desktop: readerAndScanner, pageUrl: "https://example.com/" });
    const b = interpretClusters({ desktop: structuredClone(readerAndScanner), pageUrl: "https://example.com/" });
    assert.deepEqual(a, b);
});

test("group descriptions name recorded behaviour without inferring reading or intent", () => {
    const descriptions = Object.values(ARCHETYPES).flat().map(a => a.meaning).join(" ");
    assert.doesNotMatch(descriptions, /know what|reading closely|to read|they're looking|can't find|options aren't clear|engaged and exploring/i);
    assert.equal(ARCHETYPES.desktop.find(a => a.key === "quick_deciders").meaning, "They click sooner and more often than average.");
    assert.equal(ARCHETYPES.desktop.find(a => a.key === "deep_readers").meaning, "They pause more and move the cursor slowly.");
});

test("a group close to the page average is called typical", () => {
    const result = interpretClusters({ desktop: { session_count: 90, clusters: [
        cluster(0, 30, { pause_rate: 0.5, click_rate: 0.05, move_density: 1 }),
        cluster(1, 30, { pause_rate: 0.51, click_rate: 0.05, move_density: 1.02 }),
        cluster(2, 30, { pause_rate: 0.49, click_rate: 0.05, move_density: 0.98 }),
    ] } });
    assert.ok(Object.values(result.cluster_stories).every(s => s.headline === "Typical visitors"));
});

test("behaviour that fits no archetype gets a name from its strongest traits, and names stay unique", () => {
    const result = interpretClusters({ desktop: { session_count: 100, clusters: [
        cluster(0, 50, { bottom_zone_ratio: 0.7, click_rate: 0.12, scroll_depth_reached: 0.5 }),
        cluster(1, 50, { bottom_zone_ratio: 0.2, click_rate: 0.03, scroll_depth_reached: 0.5 }),
    ] } });
    const names = Object.values(result.cluster_stories).map(s => s.headline);
    assert.equal(names[0], "Click-happy visitors");
    assert.equal(new Set(names).size, names.length);
});

test("a group falling short gets a suggestion only when its numbers say why", () => {
    const goal = { id: "g1", name: "checkout", type: "click", match: { href: "/cart" }, position: { desktop: 0.8, mobile: null } };
    const result = interpretClusters({ desktop: { session_count: 300, clusters: [
        { ...cluster(0, 100, { scroll_depth_reached: 0.95, click_rate: 0.05 }), goal_hits: { g1: 60 } },
        { ...cluster(1, 100, { scroll_depth_reached: 0.45, click_rate: 0.05 }), goal_hits: { g1: 2 } },
        { ...cluster(2, 100, { scroll_depth_reached: 0.95, click_rate: 0.12 }), goal_hits: { g1: 3 }, top_clicks: [{ text: null, href: "/cart", id: null, share: 0.6 }, { text: "Join the list", href: "/signup", id: null, share: 0.7 }] },
    ] }, pageUrl: "https://shop.example/products/boot", goal });
    const [early, busy] = result.advice;
    assert.match(early.action, /^Try moving the link to \/cart higher, or repeating it before 45% of the way down\.$/);
    assert.match(early.evidence, /scroll about 45% of the way down on average, but the link to \/cart sits at about 80%/);
    assert.match(busy.action, /^Try reviewing how “Join the list” \(\/signup\) fits the path to checkout\.$/);
    assert.match(busy.evidence, /^70% of .* follow “Join the list” \(\/signup\), and only 3% reach checkout/);
    assert.deepEqual(result.cluster_stories[0].suggestions, []);

    const unplaced = interpretClusters({ desktop: { session_count: 200, clusters: [
        { ...cluster(0, 100, { scroll_depth_reached: 0.95, click_rate: 0.05 }), goal_hits: { g1: 60 } },
        { ...cluster(1, 100, { scroll_depth_reached: 0.45, click_rate: 0.05 }), goal_hits: { g1: 2 } },
    ] }, goal: { ...goal, position: null } });
    assert.deepEqual(unplaced.advice, [], "leaving early proves nothing without knowing where the goal sits");

    const onPage = interpretClusters({ desktop: { session_count: 200, clusters: [
        { ...cluster(0, 100, { scroll_depth_reached: 0.95, click_rate: 0.05 }), goal_hits: { g1: 60 } },
        { ...cluster(1, 100, { scroll_depth_reached: 0.95, click_rate: 0.12 }), goal_hits: { g1: 3 }, top_clicks: [
            { text: "Size guide", href: null, id: null, share: 0.77 },
            { text: "Reviews", href: "/products/boot", id: null, share: 0.5 },
        ] },
    ] }, pageUrl: "https://shop.example/products/boot", goal });
    assert.deepEqual(onPage.advice, [], "a size guide or a jump to reviews keeps people on the page, so it isn't a way out");
});

test("the same suggestion on desktop and phones is given once, with both groups' numbers", () => {
    const goal = { id: "g1", name: "Added to cart", type: "click", match: { text: "Add to cart" }, position: null };
    const device = (wait, feature) => ({ session_count: 200, clusters: [
        { ...cluster(0, 100, { [feature]: 400, click_rate: 0.05 }), goal_hits: { g1: 70 } },
        { ...cluster(1, 100, { [feature]: wait, click_rate: 0.05 }), goal_hits: { g1: 10 } },
    ] });
    const result = interpretClusters({ desktop: device(2700, "dwell_before_click"), mobile: device(4200, "dwell_before_tap"),
        pageUrl: "https://shop.example/products/boot", goal });
    assert.equal(result.advice.length, 1);
    assert.equal(result.advice[0].action, "Try clarifying what “Add to cart” leads to.");
    assert.deepEqual(result.advice[0].devices, ["desktop", "mobile"]);
    assert.match(result.advice[0].evidence, /of desktop visits\) wait about 2\.7 s before clicking.+ On phones, .+of mobile visits\) wait about 4\.2 s before tapping/);
});

test("fewer than 100 analysed visits gets no suggestions and says why", () => {
    const goal = { id: "g1", name: "checkout", type: "click", match: { href: "/cart" }, position: { desktop: 0.8, mobile: null } };
    const result = interpretClusters({ desktop: { session_count: 60, structure: "clear", clusters: [
        { ...cluster(0, 30, { scroll_depth_reached: 0.95, click_rate: 0.05 }), goal_hits: { g1: 18 } },
        { ...cluster(1, 30, { scroll_depth_reached: 0.45, click_rate: 0.05 }), goal_hits: { g1: 1 } },
    ] }, goal });
    assert.deepEqual(result.advice, []);
    assert.match(result.data_note, /too few to suggest changes/);
});

test("mobile groups are named too and devices are compared in plain numbers", () => {
    const mobile = { session_count: 40, clusters: [
        cluster(0, 25, { tap_rate: 0.002, scroll_depth_reached: 0.1, attention_pause_rate: 0.02 }),
        cluster(1, 15, { tap_rate: 0.05, scroll_depth_reached: 0.85, attention_pause_rate: 0.02 }),
    ] };
    const result = interpretClusters({ desktop: readerAndScanner, mobile });
    assert.equal(result.mobile_cluster_stories[0].headline, "Quick exits");
    assert.equal(result.mobile_cluster_stories[1].headline, "Active tappers");
    assert.match(result.device_comparison, /Mobile visitors get \d+% of the way down/);
    assert.match(interpretClusters({ desktop: readerAndScanner }).device_comparison, /isn't enough mobile traffic/);
});

test("first impressions are described from the measured numbers", () => {
    const note = interpretClusters({ desktop: readerAndScanner, firstImpression: { velocity_delta_pct: 48, early_zone_breakdown: { top: 0.7 } } }).first_impression_note;
    assert.match(note, /48% faster/);
    assert.match(note, /70%/);
});

test("odd or missing numbers never leak into the text", () => {
    let seed = 11;
    const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const features = ["pause_rate", "click_rate", "move_density", "avg_cursor_velocity", "dwell_before_click", "spatial_entropy",
        "top_zone_ratio", "centre_zone_ratio", "bottom_zone_ratio", "scroll_depth_reached", "direction_change_rate"];
    for (let run = 0; run < 200; run++) {
        const clusters = Array.from({ length: 2 + Math.floor(rand() * 4) }, (_, id) => cluster(id, Math.floor(rand() * 60), Object.fromEntries(
            features.filter(() => rand() > 0.2).map(f => [f, rand() < 0.1 ? 0 : rand() * (f === "dwell_before_click" ? 3000 : 1.5)]))));
        const text = JSON.stringify(interpretClusters({ desktop: { session_count: 60, clusters }, pageUrl: "https://example.com/x" }));
        assert.doesNotMatch(text, /NaN|undefined|Infinity|null%/);
    }
});

test("groups that never click aren't described as clicking instantly", () => {
    const result = interpretClusters({ desktop: { session_count: 60, clusters: [
        cluster(0, 30, { dwell_before_click: 40, click_rate: 0, pause_rate: 0.1 }),
        cluster(1, 30, { dwell_before_click: 1500, click_rate: 0.08, pause_rate: 0.6 }),
    ] } });
    assert.doesNotMatch(result.cluster_stories[0].body, /click after about 0\.0 s|100% less/);
});

test("page types are guessed from the address", () => {
    assert.equal(guessPageType("https://example.com/"), "homepage");
    assert.equal(guessPageType("https://example.com/plans"), "pricing");
    assert.equal(guessPageType("https://example.com/docs/setup"), "help");
    assert.equal(guessPageType("https://example.com/about"), "other");
});

test("with a goal, groups that clearly reach it more are called working and the ones falling short lead", () => {
    const withGoal = structuredClone(readerAndScanner);
    withGoal.clusters[0].goal_hits = { g1: 35 };
    withGoal.clusters[1].goal_hits = { g1: 2 };
    const result = interpretClusters({ desktop: withGoal, pageUrl: "https://example.com/", goal: { id: "g1", name: "checkout", type: "click", match: { text: "Checkout" }, position: { desktop: 0.6 } } });
    const [readers, scanners] = [result.cluster_stories[0], result.cluster_stories[1]];
    assert.equal(readers.goal.standing, "above");
    assert.match(readers.body, /^50% of them reach checkout, against 31% of desktop visits that interacted\./);
    assert.deepEqual(readers.suggestions, []);
    assert.equal(scanners.goal.standing, "below");
    assert.match(scanners.body, /Only 4% of them reach checkout/);
    assert.match(scanners.suggestions[0], /^Try moving “Checkout” higher/);
    assert.equal(result.top_suggestions[0], scanners.suggestions[0]);
    assert.match(result.site_summary, /^58% of desktop visitors are slow deep scrollers\./);
});

test("visits that never interacted are left out of the comparison, and a group that never reaches the goal says so", () => {
    const withGoal = structuredClone(readerAndScanner);
    withGoal.clusters[0].goal_hits = { g1: 35 };
    withGoal.inactive_count = 80;
    withGoal.inactive_goal_hits = { g1: 1 };
    const result = interpretClusters({ desktop: withGoal, goal: { id: "g1", name: "checkout" } });
    assert.match(result.cluster_stories[0].body, /against 29% of desktop visits that interacted/);
    assert.match(result.cluster_stories[1].body, /^None of them reach checkout/);
});

test("groups that convert alike aren't called above or below however many visits never interacted", () => {
    const alike = structuredClone(readerAndScanner);
    alike.clusters[0].goal_hits = { g1: 21 };
    alike.clusters[1].goal_hits = { g1: 15 };
    alike.inactive_count = 600;
    alike.inactive_goal_hits = { g1: 0 };
    const result = interpretClusters({ desktop: alike, goal: { id: "g1", name: "checkout" } });
    assert.deepEqual(Object.values(result.cluster_stories).map(story => story.goal.standing), ["about", "about"]);
});

test("when no grouping holds up, visitors are described as alike and no group is acted on", () => {
    const result = interpretClusters({ desktop: { ...readerAndScanner, structure: "none" }, pageUrl: "https://example.com/" });
    assert.match(result.site_summary, /^No reliable groups found among desktop visits/);
    assert.match(result.data_note, /none held up/);
    assert.deepEqual(result.top_suggestions, []);
});

test("a name doesn't repeat itself", () => {
    const result = interpretClusters({ desktop: { session_count: 100, clusters: [
        cluster(0, 50, { click_rate: 0.12 }),
        cluster(1, 50, { click_rate: 0.04 }),
    ] } });
    assert.equal(result.cluster_stories[0].headline, "Click-happy visitors");
});

test("a later group isn't named after the same trait as an earlier one", () => {
    const result = interpretClusters({ desktop: { session_count: 90, clusters: [
        cluster(0, 40, { direction_change_rate: 0.3, click_rate: 0.05 }),
        cluster(1, 30, { direction_change_rate: 0.25, click_rate: 0.005 }),
        cluster(2, 20, { direction_change_rate: 0.02, click_rate: 0.05 }),
    ] } });
    const names = [0, 1].map(id => result.cluster_stories[id].headline);
    assert.equal(names.filter(name => /Re-check|Scroll-back/.test(name)).length, 1, names.join(", "));
});

test("a goal reached only a handful of times doesn't judge any group", () => {
    const fewHits = structuredClone(readerAndScanner);
    fewHits.clusters[0].goal_hits = { g1: 3 };
    const result = interpretClusters({ desktop: fewHits, goal: { id: "g1", name: "checkout" } });
    assert.ok(Object.values(result.cluster_stories).every(s => !s.goal));
});

test("a small goal gap that only clears one test, not one per group, isn't called above or below", () => {
    const groups = structuredClone(readerAndScanner);
    groups.clusters = [0, 1, 2, 3].map(id => ({ ...cluster(id, 100, readerAndScanner.clusters[id % 2].feature_means), goal_hits: { g1: id === 0 ? 32 : 20 } }));
    groups.session_count = 400;
    const result = interpretClusters({ desktop: groups, pageUrl: "https://example.com/", goal: { id: "g1", name: "checkout", type: "click", match: { text: "Checkout" } } });
    assert.equal(result.cluster_stories[0].goal.standing, "about");
});
