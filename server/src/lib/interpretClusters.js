// Names and explains visitor groups by comparing each cluster with its page's average.
// Deterministic: the same behaviour always gets the same name, so groups can be compared across runs.

const { twoSided } = require("./pvalue");

const STRONG = 0.4;
// Below this many analysed visits a group is a handful of people, too few to base a change on.
// packages/shared/src/analysis.ts keeps the same number for analyses saved before this rule.
const MIN_ADVICE_VISITS = 100;

const pct = v => `${Math.round(v * 100)}%`;
const secs = ms => `${(ms / 1000).toFixed(1)} s`;
function times(ratio) {
    if (ratio >= 1.95) return `${ratio.toFixed(1)}×`;
    if (ratio >= 1) return `${Math.round((ratio - 1) * 100)}% more`;
    return `${Math.round((1 - ratio) * 100)}% less`;
}
const asMuch = (ratio, verb) => ratio < 0.05 ? `hardly ever ${verb}` : ratio >= 1.95 ? `${verb} about ${times(ratio)} as often as average` : `${verb} about ${times(ratio)} often than average`;

// kind: "rate" compares by ratio, "share" by percentage points, "spread" on the 0-2.2 entropy scale.
const TRAITS = {
    pause_rate: {
        kind: "rate",
        up:   { adj: "Careful", noun: "pausers", say: (c, b) => asMuch(c / b, "pause") },
        down: { adj: "Restless", noun: "skimmers", say: (c, b) => asMuch(c / b, "pause") }
    },
    click_rate: {
        kind: "rate",
        up:   { adj: "Click-happy", noun: "clickers", say: (c, b) => asMuch(c / b, "click") },
        down: { adj: "Hands-off", noun: "lookers", say: (c, b) => asMuch(c / b, "click") }
    },
    move_density: {
        kind: "rate",
        up:   { adj: "Busy", noun: "explorers", say: (c, b) => `move the cursor about ${times(c / b)} ${c / b >= 1.95 ? "as much as average" : "than average"}` },
        down: { adj: "Still", noun: "visitors", say: (c, b) => `move the cursor about ${times(c / b)} than average` }
    },
    avg_cursor_velocity: {
        kind: "rate",
        up:   { adj: "Fast", noun: "scanners", say: (c, b) => `move the cursor ${c / b >= 1.95 ? `about ${times(c / b)} as fast as` : `about ${times(c / b)} quickly than`} average` },
        down: { adj: "Slow", noun: "browsers", say: (c, b) => `move the cursor about ${Math.round((1 - c / b) * 100)}% more slowly than average` }
    },
    dwell_before_click: {
        kind: "rate",
        up:   { adj: "Hesitant", noun: "browsers", say: (c, b) => `wait about ${secs(c)} before clicking (page average ${secs(b)})` },
        down: { adj: "Decisive", noun: "clickers", say: (c, b) => `click after about ${secs(c)} (page average ${secs(b)})` }
    },
    spatial_entropy: {
        kind: "spread",
        up:   { adj: "Wide-ranging", noun: "roamers", say: () => "move the cursor across most of the page" },
        down: { adj: "Focused", noun: "visitors", say: () => "keep the cursor in one area of the page" }
    },
    top_zone_ratio: {
        kind: "share",
        up:   { adj: "Top-of-page", noun: "scanners", say: (c, b) => `spend ${pct(c)} of their cursor time in the top third (page average ${pct(b)})` }
    },
    centre_zone_ratio: {
        kind: "share",
        up:   { adj: "Mid-page", noun: "visitors", say: (c, b) => `spend ${pct(c)} of their cursor time in the middle third (page average ${pct(b)})` }
    },
    bottom_zone_ratio: {
        kind: "share",
        up:   { adj: "Bottom-of-page", noun: "visitors", say: (c, b) => `spend ${pct(c)} of their cursor time in the bottom third (page average ${pct(b)})` }
    },
    scroll_depth_reached: {
        kind: "share",
        up:   { adj: "Deep-scrolling", noun: "scrollers", say: (c, b) => `get ${pct(c)} of the way down the page (page average ${pct(b)})` },
        down: { adj: "Above-the-fold", noun: "visitors", say: (c, b) => `only get ${pct(c)} of the way down the page (page average ${pct(b)})` }
    },
    direction_change_rate: {
        kind: "rate",
        up:   { adj: "Re-checking", noun: "scrollers", say: (c, b) => asMuch(c / b, "scroll back up") }
    },
    scroll_burst_rate: {
        kind: "rate",
        up:   { adj: "Stop-start", noun: "scrollers", say: (c, b) => asMuch(c / b, "scroll in bursts") }
    },
    tap_rate: {
        kind: "rate",
        up:   { adj: "Tap-happy", noun: "tappers", say: (c, b) => asMuch(c / b, "tap") },
        down: { adj: "Hands-off", noun: "lookers", say: (c, b) => asMuch(c / b, "tap") }
    },
    scroll_velocity_rate: {
        kind: "rate",
        up:   { adj: "Fast-scrolling", noun: "skimmers", say: (c, b) => `scroll about ${times(c / b)} ${c / b >= 1.95 ? "as fast as average" : "quickly than average"}` },
        down: { adj: "Slow-scrolling", noun: "scrollers", say: (c, b) => `scroll about ${Math.round((1 - c / b) * 100)}% more slowly than average` }
    },
    attention_pause_rate: {
        kind: "rate",
        up:   { adj: "Careful", noun: "pausers", say: (c, b) => asMuch(c / b, "pause scrolling") },
        down: { adj: "Restless", noun: "skimmers", say: (c, b) => asMuch(c / b, "pause scrolling") }
    },
    avg_attention_pause_ms: {
        kind: "rate",
        up:   { adj: "Lingering", noun: "pausers", say: (c, b) => `stop for about ${secs(c)} at a time (page average ${secs(b)})` }
    },
    dwell_before_tap: {
        kind: "rate",
        up:   { adj: "Hesitant", noun: "tappers", say: (c, b) => `wait about ${secs(c)} before tapping (page average ${secs(b)})` },
        down: { adj: "Decisive", noun: "tappers", say: (c, b) => `tap after about ${secs(c)} (page average ${secs(b)})` }
    }
};

const PAGE_TYPES = {
    homepage: "Homepage", pricing: "Pricing page", product: "Product page", article: "Article or blog post",
    help: "Help or docs page", checkout: "Cart or checkout", signin: "Sign-up or sign-in page", other: "Unclear"
};

const ARCHETYPES = {
    desktop: [
        {
            key: "deep_readers", name: "Slow pausers", traits: { pause_rate: 1, avg_cursor_velocity: -1 },
            meaning: "They pause more and move the cursor slowly."
        },
        {
            key: "hesitant", name: "Slow to click", traits: { dwell_before_click: 1, click_rate: -1 },
            meaning: "They wait longer before clicking and click less often."
        },
        {
            key: "deliberate", name: "Slow-start clickers", traits: { dwell_before_click: 1, click_rate: 1 },
            meaning: "They wait longer before the first click, then click more often."
        },
        {
            key: "explorers", name: "Active explorers", traits: { move_density: 1, click_rate: 1, spatial_entropy: 1 },
            meaning: "They move the cursor across more of the page and click more often."
        },
        {
            key: "header_scanners", name: "Headliners", traits: { top_zone_ratio: 1, scroll_depth_reached: -1 },
            meaning: "They stay in the top section and rarely go further down."
        },
        {
            key: "skimmers", name: "Content skimmers", traits: { pause_rate: -1, avg_cursor_velocity: 1 },
            meaning: "They move the cursor faster and pause less often."
        },
        {
            key: "passive", name: "Passive visitors", traits: { move_density: -1, click_rate: -1 },
            meaning: "They move the cursor and click less often."
        },
        {
            key: "bottom_readers", name: "Bottom-of-page scrollers", traits: { bottom_zone_ratio: 1, scroll_depth_reached: 1 },
            meaning: "They scroll further down and more of their cursor activity is in the bottom third."
        },
        {
            key: "quick_deciders", name: "Quick clickers", traits: { click_rate: 1, dwell_before_click: -1 },
            meaning: "They click sooner and more often than average."
        },
        {
            key: "rechecking", name: "Re-checkers", traits: { direction_change_rate: 1 },
            meaning: "They scroll back up more often than average."
        },
        {
            key: "window_shoppers", name: "Deep scrollers, few clicks", traits: { scroll_depth_reached: 1, click_rate: -1 },
            meaning: "They scroll further down the page but click less often."
        },
        {
            key: "searchers", name: "Wide cursors, few clicks", traits: { move_density: 1, spatial_entropy: 1, click_rate: -1 },
            meaning: "They move the cursor across more of the page without clicking much."
        },
        {
            key: "methodical", name: "Slow deep scrollers", traits: { pause_rate: 1, scroll_depth_reached: 1, avg_cursor_velocity: -1 },
            meaning: "They scroll further down, pause more and move the cursor slowly."
        },
        {
            key: "speed_scrollers", name: "Speed scrollers", traits: { scroll_burst_rate: 1, pause_rate: -1 },
            meaning: "They scroll in quick bursts and rarely stop."
        },
        {
            key: "comparers", name: "Scroll-back clickers", traits: { direction_change_rate: 1, click_rate: 1 },
            meaning: "They scroll back up and click more often than average."
        }
    ],
    mobile: [
        {
            key: "m_readers", name: "Slow scrollers", traits: { attention_pause_rate: 1, scroll_velocity_rate: -1 },
            meaning: "They pause scrolling more often and scroll more slowly."
        },
        {
            key: "m_skimmers", name: "Thumb skimmers", traits: { scroll_velocity_rate: 1, attention_pause_rate: -1 },
            meaning: "They flick through the page quickly without stopping much."
        },
        {
            key: "m_tappers", name: "Active tappers", traits: { tap_rate: 1, scroll_depth_reached: 1 },
            meaning: "They scroll further down and tap more often."
        },
        {
            key: "m_quick_exits", name: "Quick exits", traits: { tap_rate: -1, scroll_depth_reached: -1 },
            meaning: "They scroll less far and tap less often."
        },
        {
            key: "m_hesitant", name: "Hesitant tappers", traits: { dwell_before_tap: 1, tap_rate: -1 },
            meaning: "They take a long time before tapping, and tap rarely."
        },
        {
            key: "m_rechecking", name: "Re-checkers", traits: { direction_change_rate: 1 },
            meaning: "They scroll back up more often than average."
        },
        {
            key: "m_deep", name: "Deep scrollers", traits: { scroll_depth_reached: 1 },
            meaning: "They scroll further down the page than average."
        },
        {
            key: "m_window_shoppers", name: "Deep scrollers, few taps", traits: { scroll_depth_reached: 1, tap_rate: -1 },
            meaning: "They scroll further down the page but tap less often."
        },
        {
            key: "m_speed", name: "Speed scrollers", traits: { scroll_burst_rate: 1, attention_pause_rate: -1 },
            meaning: "They scroll in quick bursts and rarely stop."
        },
        {
            key: "m_lingering", name: "Lingering scrollers", traits: { avg_attention_pause_ms: 1, attention_pause_rate: 1 },
            meaning: "They pause scrolling more often and for longer."
        },
        {
            key: "m_first_screen", name: "First-screen pausers", traits: { attention_pause_rate: 1, scroll_depth_reached: -1 },
            meaning: "They pause scrolling more often and stay nearer the top."
        }
    ]
};

function guessPageType(pageUrl) {
    let path = "";
    try { path = new URL(pageUrl).pathname.toLowerCase(); } catch { path = String(pageUrl || "").toLowerCase(); }
    if (!path) return "other";
    if (path === "/" || /^\/(index\.html?|home)?$/.test(path)) return "homepage";
    if (/(pricing|plans|subscribe|membership)/.test(path)) return "pricing";
    if (/(cart|checkout|basket|payment)/.test(path)) return "checkout";
    if (/(login|log-in|signin|sign-in|signup|sign-up|register)/.test(path)) return "signin";
    if (/(help|docs|faq|support|guide)/.test(path)) return "help";
    if (/(blog|post|article|news|stories)/.test(path)) return "article";
    if (/(product|item|shop|store|\/p\/)/.test(path)) return "product";
    return "other";
}

function baselines(clusters) {
    const total = clusters.reduce((s, c) => s + (c.n || 0), 0) || 1;
    const means = {};
    for (const feature of Object.keys(TRAITS)) {
        let sum = 0, weight = 0;
        for (const c of clusters) {
            const v = c.feature_means?.[feature];
            if (typeof v === "number" && Number.isFinite(v)) { sum += v * (c.n || 0); weight += c.n || 0; }
        }
        if (weight > 0) means[feature] = sum / weight;
    }
    return { means, total };
}

function strength(kind, value, base) {
    let z;
    if (kind === "rate") {
        if (!(base > 0)) return 0;
        z = value > 0 ? Math.log2(value / base) : -2;
    } else if (kind === "share") {
        z = (value - base) / 0.2;
    } else {
        z = (value - base) / 0.3;
    }
    return Math.max(-2, Math.min(2, z));
}

function clusterTraits(cluster, base, significance) {
    const traits = [];
    for (const [feature, def] of Object.entries(TRAITS)) {
        const value = cluster.feature_means?.[feature];
        const b = base.means[feature];
        if (typeof value !== "number" || typeof b !== "number") continue;
        // A group that (almost) never clicks or taps has no real wait before clicking, not a zero-second one.
        if ((feature === "dwell_before_click" || feature === "dwell_before_tap") && value < 100) continue;
        const z = strength(def.kind, value, b);
        const weight = significance.size === 0 || significance.has(feature) ? 1 : 0.5;
        const side = z > 0 ? def.up : def.down;
        traits.push({ feature, value, average: b, z, weight, side, score: Math.abs(z) * weight });
    }
    return traits.sort((a, b) => b.score - a.score);
}

function archetypeFit(archetype, byFeature) {
    const wanted = Object.entries(archetype.traits);
    let score = 0;
    for (const [feature, sign] of wanted) {
        const t = byFeature[feature];
        const agreement = t ? sign * t.z : 0;
        if (agreement < 0.25) return 0;
        score += Math.min(agreement, 1.5) * t.weight;
    }
    // Matching more traits is stronger evidence than one extreme trait.
    return (score / wanted.length) * (0.85 + 0.15 * wanted.length);
}

// A group tracked from the last analysis keeps its name while it still roughly fits, so a small drift doesn't
// rename it.
const KEEP_NAME = 0.3;

function matchArchetype(traits, archetypes, taken, previousKey = null) {
    const byFeature = Object.fromEntries(traits.map(t => [t.feature, t]));
    const previous = previousKey && !taken.has(previousKey) && archetypes.find(a => a.key === previousKey);
    if (previous && archetypeFit(previous, byFeature) >= KEEP_NAME) return previous;
    let best = null;
    for (const archetype of archetypes) {
        if (taken.has(archetype.key)) continue;
        const score = archetypeFit(archetype, byFeature);
        if (score >= 0.5 && (!best || score > best.score)) best = { archetype, score };
    }
    return best?.archetype || null;
}

// "Click-happy visitors": the second strongest trait describes the strongest one. Traits that already named
// another group are skipped, so two groups aren't both called after scrolling back up.
function composedName(strong, usedFeatures) {
    const fresh = strong.filter(t => !usedFeatures.has(t.feature));
    const pick = fresh.length ? fresh : strong;
    // Avoids names like "Click-happy clickers".
    const name = (adj, noun) => adj.toLowerCase().includes(noun.slice(0, 3).toLowerCase()) ? `${adj} visitors` : `${adj} ${noun}`;
    if (pick.length >= 2 && pick[1].side.adj !== pick[0].side.adj) return name(pick[1].side.adj, pick[0].side.noun);
    return name(pick[0].side.adj, pick[0].side.noun);
}

function describeCluster(cluster, base, significance, archetypes, taken, used) {
    const traits = clusterTraits(cluster, base, significance);
    const strong = traits.filter(t => Math.abs(t.z) >= STRONG && t.side);
    const evidence = strong.slice(0, 3).map(t => t.side.say(t.value, t.average));
    const traitData = strong.slice(0, 4).map(t => ({
        feature: t.feature, value: t.value, page_average: t.average, description: t.side.say(t.value, t.average)
    }));

    if (strong.length === 0) {
        const body = "They behave close to the page average on every measure, so they're the baseline the other groups are compared with.";
        return { key: "typical", headline: "Typical visitors", traits: traitData, body, summary: body, suggestions: [] };
    }

    const archetype = matchArchetype(traits, archetypes, taken, cluster.track?.previous_key);
    let headline = archetype ? archetype.name : composedName(strong, used.features);
    if (used.names.has(headline)) headline = composedName(strong.slice(1).length ? strong.slice(1) : strong, used.features);
    if (used.names.has(headline)) headline = `${headline} (group ${cluster.id + 1})`;
    if (archetype) taken.add(archetype.key);
    used.names.add(headline);
    for (const feature of archetype ? Object.keys(archetype.traits) : [strong[0].feature]) used.features.add(feature);

    const meaning = archetype?.meaning || "";
    const body = `They ${evidence.join(", ").replace(/, ([^,]*)$/, " and $1")}. ${meaning}`.trim();
    return { key: archetype?.key || "composed", headline, body, summary: meaning, traits: traitData, suggestions: [] };
}

// Each group's goal rate against the other visits that interacted (two-proportion test), "above" or "below" only
// where it holds after Holm's correction across the groups, so no group is called a winner or loser by chance.
// Visits that never interacted aren't in any group, so counting them in the rest would make every group look better.
function goalStandings(clusters, goal) {
    const visits = clusters.reduce((sum, c) => sum + (c.n || 0), 0);
    const reachedAll = clusters.reduce((sum, c) => sum + (c.goal_hits?.[goal.id] || 0), 0);
    const average = visits ? reachedAll / visits : 0;
    const rows = clusters.map(c => {
        const n = c.n || 0, reached = c.goal_hits?.[goal.id] || 0;
        const rate = n ? reached / n : 0;
        const restN = visits - n, restRate = restN > 0 ? (reachedAll - reached) / restN : average;
        const se = n && restN > 0 ? Math.sqrt(Math.max(average * (1 - average), 1e-6) * (1 / n + 1 / restN)) : 0;
        return { id: c.id, rate, average, reached, p: se ? twoSided((rate - restRate) / se) : 1, up: rate > restRate };
    });
    const order = [...rows].sort((a, b) => a.p - b.p);
    let holding = true;
    order.forEach((row, i) => { holding = holding && row.p <= 0.05 / (rows.length - i); row.holds = holding; });
    return Object.fromEntries(rows.map(r => [r.id, { rate: r.rate, average: r.average, reached: r.reached, standing: r.holds ? (r.up ? "above" : "below") : "about" }]));
}

function goalSentence(standing, goal, deviceLabel) {
    const against = `against ${pct(standing.average)} of ${deviceLabel} visits that interacted`;
    if (standing.standing === "above") return `${pct(standing.rate)} of them reach ${goal.name}, ${against}.`;
    if (standing.standing === "below") return standing.reached === 0 ? `None of them reach ${goal.name}, ${against}.` : `Only ${pct(standing.rate)} of them reach ${goal.name}, ${against}.`;
    return "";
}

// A clear gap on the goal is the most useful thing to know about a group, so it leads the description.
function addGoal(story, standing, goal, deviceLabel) {
    story.goal = { name: goal.name, ...standing };
    const sentence = goalSentence(standing, goal, deviceLabel);
    if (!sentence) return;
    story.body = `${sentence} ${story.body}`;
}

// What the goal is, as a thing on the page ("the link to /products/"), or reaching a page ("going on to Order placed").
function goalTarget(goal) {
    const match = goal?.match || {};
    if (goal?.type === "click") return match.href ? `the link to ${match.href}` : match.text ? `“${match.text}”` : `#${match.id}`;
    if (goal?.type === "form") return "the form";
    if (goal?.type === "attention") return goal.match?.kind === "section" ? `“${goal.match.section}”` : "the end of the page";
    return `going on to ${goal?.name}`;
}

const clickLabel = target => target.text ? `“${target.text}”` : target.href ? `the link to ${target.href}` : `#${target.id}`;

function isGoalTarget(goal, target) {
    if (goal?.type === "page") return !!goal.match?.page && target.href === goal.match.page;
    const match = goal?.type === "click" ? goal.match || {} : {};
    if (match.id) return target.id === match.id;
    if (match.href) return target.href === match.href;
    if (match.text) return String(target.text || "").toLowerCase() === String(match.text).toLowerCase();
    return false;
}

// The tracker records a same-site link as its path and another site as its hostname. Buttons, toggles and links
// back to this page (a size guide, a gallery, "#reviews") keep people on the page, so they aren't a way out.
function leavesPage(target, pagePath) {
    return !!target.href && target.href !== pagePath && /^\/|^[a-z0-9.-]+\.[a-z]{2,}$/i.test(target.href);
}

function pathOf(pageUrl) {
    try { return new URL(pageUrl).pathname; } catch { return pageUrl || null; }
}

const ratio = (cluster, base, feature) => {
    const value = cluster.feature_means?.[feature], average = base.means[feature];
    return typeof value === "number" && average > 0 ? value / average : null;
};

// Only a group that clearly falls short of the goal gets a suggestion, and only when its numbers say why:
// it leaves before reaching the goal on the page, it mostly follows a link off the page, or it hesitates.
// Anything vaguer is left to the site owner reading the groups.
function adviceFor(cluster, story, base, goal, deviceLabel, visits, pagePath) {
    const standing = story.goal;
    if (!goal || standing?.standing !== "below") return null;
    const target = goalTarget(goal);
    const group = story.headline.toLowerCase();
    const who = `${story.headline} (${pct((cluster.n || 0) / visits)} of ${deviceLabel} visits)`;
    const reach = standing.reached === 0 ? `none of them reach ${goal.name}` : `only ${pct(standing.rate)} reach ${goal.name}`;
    const vs = `against ${pct(standing.average)} of visits that interacted`;

    const depth = cluster.feature_means?.scroll_depth_reached;
    const position = goal.position?.[deviceLabel === "mobile" ? "mobile" : "desktop"];
    if (goal.type !== "attention" && typeof depth === "number" && typeof position === "number" && depth + 0.05 < position) {
        return {
            action: `Try moving ${target} higher, or repeating it before ${pct(depth)} of the way down.`,
            evidence: `${who} scroll about ${pct(depth)} of the way down on average, but ${target} sits at about ${pct(position)}; ${reach} (${vs}).`
        };
    }
    const rival = (cluster.top_clicks || []).find(t => t.share >= 0.25 && !isGoalTarget(goal, t) && leavesPage(t, pagePath));
    if (rival) {
        const exit = rival.text ? `${clickLabel(rival)} (${rival.href})` : `the link to ${rival.href}`;
        return {
            action: `Try reviewing how ${exit} fits the path to ${goal.name}.`,
            evidence: `${pct(rival.share)} of ${group} (${pct((cluster.n || 0) / visits)} of ${deviceLabel} visits) follow ${exit}, and ${reach} (${vs}).`,
            rival: clickLabel(rival)
        };
    }
    const wait = ratio(cluster, base, deviceLabel === "mobile" ? "dwell_before_tap" : "dwell_before_click");
    const waitMs = cluster.feature_means?.[deviceLabel === "mobile" ? "dwell_before_tap" : "dwell_before_click"];
    if ((goal.type === "click" || goal.type === "form") && wait !== null && wait >= 1.5 && waitMs >= 1000) {
        return {
            action: `Try clarifying what ${target} leads to.`,
            evidence: `${who} wait about ${secs(waitMs)} before ${deviceLabel === "mobile" ? "tapping" : "clicking"}, ${wait.toFixed(1)}× the page average, and ${reach} (${vs}).`
        };
    }
    return null;
}

function describeDevice(result, archetypes, deviceLabel, goal = null, pagePath = null) {
    const clusters = (result?.clusters || []).filter(c => (c.n || 0) > 0);
    if (clusters.length === 0) return null;
    const base = baselines(clusters);
    const significance = new Set((result.kruskal_wallis || []).filter(r => r.significant === "yes").map(r => r.feature));
    const taken = new Set(), used = { names: new Set(), features: new Set() };
    // Largest groups claim archetypes first.
    const ordered = [...clusters].sort((a, b) => (b.n || 0) - (a.n || 0));
    const stories = {};
    const naming = [...ordered].sort((a, b) => Number(!!b.track?.previous_key) - Number(!!a.track?.previous_key));
    for (const c of naming) stories[c.id] = describeCluster(c, base, significance, archetypes, taken, used);

    // With a goal and enough visits reaching it, groups are judged by it, and suggestions start with the
    // groups falling furthest short.
    let priority = ordered, goalAverage = null;
    const grouped = clusters.reduce((sum, c) => sum + (c.goal_hits?.[goal?.id] || 0), 0);
    const visits = base.total + (result.inactive_count || 0);
    if (goal && grouped >= 5) {
        const standings = goalStandings(clusters, goal);
        const average = goalAverage = Object.values(standings)[0]?.average ?? 0;
        for (const c of clusters) addGoal(stories[c.id], standings[c.id], goal, deviceLabel);
        const missing = c => (c.n || 0) * Math.max(0, average - standings[c.id].rate);
        priority = [...ordered].sort((a, b) => missing(b) - missing(a) || (b.n || 0) - (a.n || 0));
    }
    const advice = [];
    if (result.structure !== "none" && (result.session_count || 0) >= MIN_ADVICE_VISITS) {
        for (const c of priority) {
            const item = adviceFor(c, stories[c.id], base, goal, deviceLabel, visits, pagePath);
            if (item) { stories[c.id].suggestions = [item.action]; advice.push({ ...item, device: deviceLabel, group: stories[c.id].headline }); }
        }
    }
    const alike = result.structure === "none" ? alikeNote(result, deviceLabel, goal, goalAverage) : null;
    return { stories, ordered, priority, base, visits, alike, advice, structure: result.structure || null };
}

function alikeNote(result, label, goal, goalAverage) {
    const depth = weightedMean(result, "scroll_depth_reached");
    const actions = weightedMean(result, label === "mobile" ? "tap_rate" : "click_rate");
    const parts = [`No reliable groups found among these ${label} visits. The measures below describe them together; this doesn't establish that they all behave alike.`];
    if (depth != null && actions != null) parts.push(`On average they get ${pct(depth)} of the way down the page and ${label === "mobile" ? "tap" : "click"} about ${(actions * 60).toFixed(1)} times a minute.`);
    if (goal && goalAverage != null) parts.push(`${pct(goalAverage)} of ${label} visits that interacted reach ${goal.name}.`);
    return parts.join(" ");
}

function dataNote(result) {
    const n = result?.session_count || 0;
    const visits = `${n.toLocaleString("en-US")} desktop visit${n === 1 ? "" : "s"} with recorded interaction`;
    if (result?.structure === "none") return `Based on ${visits}. Every split was checked against groupless data and on samples of the visits, and none held up.`;
    if (n < MIN_ADVICE_VISITS) return `Based on only ${visits}, too few to suggest changes. Treat these groups as early signs that may change as more visitors arrive.`;
    if (result?.structure === "some") return `Based on ${visits}. The groups overlap, so read the differences between them as tendencies rather than sharp lines.`;
    if (result?.structure === "clear") return `Based on ${visits}. The groups are well separated and held up when re-checked on samples of the data.`;
    return `Based on ${visits}. Group reliability wasn't recorded in this analysis.`;
}

function firstImpressionNote(fi) {
    let note = null;
    const delta = fi?.velocity_delta_pct;
    if (delta != null) {
        if (delta > 20) note = `In the first five seconds visitors move the cursor ${Math.round(delta)}% faster than later on.`;
        else if (delta < -20) note = `Visitors move the cursor ${Math.round(-delta)}% more slowly in the first five seconds than later on.`;
        else note = "Visitors move the cursor at about the same pace in the first five seconds as later on.";
    } else if (fi?.early_pauses_per_min != null && fi.rest_pauses_per_min > 0) {
        const ratio = fi.early_pauses_per_min / fi.rest_pauses_per_min;
        if (ratio >= 1.5) note = "Visitors pause cursor movement more often in the first five seconds than later on.";
        else if (ratio <= 0.67) note = "Visitors pause cursor movement less often in the first five seconds than later on.";
        else note = "Visitors pause about as often in the first five seconds as later on.";
    }
    if (!note) return "There aren't enough longer desktop visits yet to compare the first five seconds with the rest of the visit.";
    const top = fi.early_zone_breakdown?.top;
    if (typeof top === "number" && top >= 0.6) note += ` Most of that early movement (${pct(top)}) is in the top third of the page.`;
    return note;
}

function weightedMean(result, feature) {
    const clusters = result?.clusters || [];
    let sum = 0, weight = 0;
    for (const c of clusters) {
        const v = c.feature_means?.[feature];
        if (typeof v === "number") { sum += v * (c.n || 0); weight += c.n || 0; }
    }
    return weight ? sum / weight : null;
}

function deviceComparison(desktop, mobile) {
    if (!mobile?.clusters?.length) return "There isn't enough mobile traffic on this page to compare devices yet.";
    const parts = [];
    const dDepth = weightedMean(desktop, "scroll_depth_reached"), mDepth = weightedMean(mobile, "scroll_depth_reached");
    if (dDepth != null && mDepth != null) parts.push(`Mobile visitors get ${pct(mDepth)} of the way down the page on average, versus ${pct(dDepth)} on desktop.`);
    const clicks = weightedMean(desktop, "click_rate"), taps = weightedMean(mobile, "tap_rate");
    if (clicks != null && taps != null) parts.push(`They tap about ${(taps * 60).toFixed(1)} times a minute, compared with ${(clicks * 60).toFixed(1)} clicks a minute on desktop.`);
    return parts.join(" ") || "Mobile and desktop visitors were analyzed separately; their measures aren't directly comparable on this page.";
}

function summarise(device, label) {
    if (!device) return "";
    if (device.structure === "none") return `No reliable groups found among ${label} visits on this page.`;
    const [first, second] = device.ordered;
    const share = c => pct((c.n || 0) / device.visits);
    const a = device.stories[first.id];
    let text = `${share(first)} of ${label} visitors are ${a.headline.toLowerCase()}.`;
    if (a.goal && a.goal.standing !== "about") text += ` ${a.body.split(". ")[0].replace(/\.$/, "")}.`;
    else if (a.key !== "typical" && a.traits[0]) text += ` They ${a.traits[0].description}.`;
    if (second) text += ` Another ${share(second)} are ${device.stories[second.id].headline.toLowerCase()}.`;
    return text;
}

function interpretClusters({ desktop, mobile = null, pageUrl = null, firstImpression = null, goal = null }) {
    const pageType = guessPageType(pageUrl);
    const pagePath = pathOf(pageUrl);
    const d = describeDevice(desktop, ARCHETYPES.desktop, "desktop", goal, pagePath);
    const m = describeDevice(mobile, ARCHETYPES.mobile, "mobile", goal, pagePath);
    const advice = (d?.advice || []).map(a => ({ ...a }));
    for (const item of m?.advice || []) {
        const same = advice.find(a => (a.rival && a.rival === item.rival) || a.action === item.action);
        if (!same) advice.push(item);
        else if (same.device !== "mobile") {
            same.evidence = `${same.evidence} On phones, ${item.evidence.charAt(0).toLowerCase()}${item.evidence.slice(1)}`;
            same.devices = ["desktop", "mobile"];
        }
    }
    advice.splice(2);

    let siteSummary = summarise(d, "desktop");
    if (d?.structure === "none" && m?.structure === "none") siteSummary = "No reliable groups found among desktop or phone visits on this page.";
    else if (m) siteSummary = `${siteSummary} ${summarise(m, "mobile")}`.trim();

    return {
        source: "rules",
        page_type: PAGE_TYPES[pageType],
        site_summary: siteSummary || "Not enough visitors yet to describe how people use this page.",
        cluster_stories: d?.stories || {},
        mobile_cluster_stories: m?.stories || {},
        top_suggestions: advice.map(a => a.action),
        advice,
        alike: { desktop: d?.alike || null, mobile: m?.alike || null },
        data_note: dataNote(desktop),
        first_impression_note: firstImpressionNote(firstImpression),
        device_comparison: deviceComparison(desktop, mobile)
    };
}

module.exports = { interpretClusters, guessPageType, ARCHETYPES, TRAITS };
