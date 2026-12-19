// Turns one person's visit to a site into the session documents the collector would have stored.
const path = require("node:path");
const { createRequire } = require("node:module");
const shop = require("../../server/scripts/demo-visits");
const world = require("./world.cjs");

const serverRequire = createRequire(path.join(__dirname, "..", "..", "server", "package.json"));
const { eventHits, attentionHits, pageGoalMarks } = serverRequire("./src/lib/goals");
const { groupPage } = serverRequire("./src/lib/pageGroups");
const { inSample } = serverRequire("./src/lib/sampling");
const { cleanEvents } = serverRequire("./src/lib/privacy");

const { rand, chance, between, normal, clamp, arrival } = shop;
const DAY_MS = 86400000;
const KEPT = new Set(["click", "tap", "form_submit"]);

function startTime(now, day) {
    let at;
    do {
        const hour = clamp(Math.round(14 + 4.5 * normal()), 0, 23);
        at = Math.floor(now / DAY_MS) * DAY_MS - day * DAY_MS + hour * 3600000 + Math.floor(rand() * 3600000);
    } while (day === 0 && at > now);
    return at;
}

function viewOf(site, page, layouts, t) {
    // Only the shops share the pictured store's layouts.
    const view = shop.planView(page, site.kind === "shop" ? shop.layoutFor(layouts, page, t.device) : undefined, t);
    for (const step of view.steps) if (step.click?.href?.endsWith("/sample")) step.click = { ...step.click, href: page };
    return view;
}

// `rates` gives the share of each page's visits that keep full detail, as the collector decides it.
function journey({ site, layouts, rates, goals, groups, now, day, id }) {
    const origin = `https://${site.host}`;
    const bot = day === world.BOT_DAY && chance(0.35);
    const arrived = arrival(day, site.phone);
    const { mobile, traits } = arrived;
    const referrer = bot ? "" : arrived.referrer;

    const docs = [];
    let at = startTime(now, day), page = world.start(site), from = referrer;
    for (let step = 0; page && step < 12; step++) {
        const view = viewOf(site, page, layouts, traits);
        const left = bot || (step === 0 && chance(0.05 + 0.1 * (1 - traits.intent)));
        const { events, durationMs } = left
            ? shop.bounce(at, view.height, mobile ? 700 : Math.round(clamp(820 + 110 * normal(), 620, 1080)))
            : (mobile ? shop.phoneEvents : shop.desktopEvents)(at, view, traits);
        if (at > now) break;
        if (!left && page.startsWith("/journal/") && chance(0.03 + 0.08 * traits.intent)) {
            events.push({ type: "form_submit", form: { id: "newsletter", name: null, action: null }, timestamp: Math.round(at + durationMs - 400) });
        }
        const full = origin + page;
        const grouped = groupPage(full, groups);
        const count = type => events.reduce((n, e) => n + (e.type === type ? 1 : 0), 0);
        const sessionId = `${id}-${step}`;
        const detailed = inSample(sessionId, rates(grouped.page));
        const doc = {
            site_key: site.key, session_id: sessionId, visitor_id: `v${id}.${Math.floor(at / DAY_MS)}`, page: grouped.page, page_path: grouped.path,
            device_type: traits.device, referrer: from, start_time: at, end_time: Math.round(at + durationMs), updated_at: Math.round(at + durationMs),
            visible_ms: Math.round(durationMs),
            max_scroll_depth: events.reduce((max, e) => (e.type === "scroll" || e.type === "page_load" ? Math.max(max, e.scroll_depth || 0) : max), 0),
            summary: {
                duration_ms: Math.round(durationMs), total_events: events.length, mouse_moves: count("mousemove"),
                cursor_pauses: count("cursor_pause"), clicks: count("click"), scrolls: count("scroll"), taps: count("tap"),
                attention_pauses: count("attention_pause")
            },
            events: cleanEvents(detailed ? events : events.filter(e => KEPT.has(e.type))),
            detailed, batches: [1]
        };
        const hits = [...eventHits(goals, doc, events), ...attentionHits(goals, doc)];
        if (hits.length) doc.goal_hits = hits;
        docs.push(doc);
        if (left) break;
        at = doc.end_time + between(2000, 8000);
        from = full;
        page = world.next(site, page, view, traits, day);
    }
    for (const [sessionId, ids] of pageGoalMarks(goals, docs)) {
        const doc = docs.find(d => d.session_id === sessionId);
        doc.goal_hits = [...new Set([...(doc.goal_hits || []), ...ids])];
    }
    return docs;
}

// Page views per journey and each page's share of them, to size the work and the full-detail samples.
function survey(site, layouts, groups, journeys = 3000) {
    const pages = new Map();
    let views = 0;
    for (let i = 0; i < journeys; i++) {
        for (const doc of journey({ site, layouts, rates: () => 0, goals: [], groups, now: Date.now(), day: 1 + (i % 100), id: `survey${i}` })) {
            pages.set(doc.page, (pages.get(doc.page) || 0) + 1);
            views++;
        }
    }
    return { perJourney: views / journeys, share: new Map([...pages].map(([page, n]) => [page, n / views])) };
}

module.exports = { journey, survey, serverRequire };
