// Fills a local site with three months of made-up shoppers walking the demo store's real page layouts.
// Run scripts/shoot-demo.js first. docker compose exec server node scripts/seed-demo.js [site_key]
//
// Nothing assigns a group or an outcome: behaviour and adding to cart follow from each visitor's traits and actions.
// What happens over the three months is in STORY: each event changes what people can do or who arrives, never a result.
require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
const mongoose = require("mongoose");
const { MONGODB_URI } = require("../src/config");
const { Account, Session, PageShot } = require("../src/db/models");
const { rebuildSite } = require("../src/lib/pageDays");
const { backfillGoal } = require("../src/lib/goalHits");

const DAY_MS = 24 * 60 * 60 * 1000;
const VISITORS = Number.isInteger(Number(process.env.DEMO_VISITORS)) && process.env.DEMO_VISITORS !== "" ? Math.max(0, Number(process.env.DEMO_VISITORS)) : 4800;
const HISTORY_DAYS = 91;

const {
    STORY, rand, between, normal, chance, clamp, arrival, onSale,
    journey, layoutFor, planView, desktopEvents, phoneEvents, bounce
} = require("./demo-visits");

function isLocal(uri) {
    try { return ["mongo", "localhost", "127.0.0.1"].includes(new URL(uri).hostname); } catch { return false; }
}

(async () => {
    if (!isLocal(MONGODB_URI)) throw new Error("seed-demo only runs against a local database");
    await mongoose.connect(MONGODB_URI);

    const requested = process.argv[2];
    const account = requested
        ? await Account.findOne({ $or: [{ site_key: requested }, { "sites.key": requested }] })
        : await Account.findOne().sort({ created_at: -1 });
    if (!account) throw new Error("no account yet: sign in to the local dashboard once, then run this again");
    const site = account.sites.find(s => s.key === requested) || account.sites[0];
    const origin = site.url || "https://morrowpine.example";
    const shots = await PageShot.find({ site_key: site.key, layout: { $exists: true } }).lean();
    const layouts = Object.fromEntries(shots.map(s => [`${s.page.replace(origin, "")}|${s.device}`, { ...s.layout, height: s.page_height }]));
    if (!layouts["/products/:product|desktop"]) throw new Error("no demo page layouts yet: run scripts/shoot-demo.js first");

    const docs = [];
    const now = Date.now();
    for (let v = 0; v < VISITORS; v++) {
        // Traffic grows steadily, like a store that's starting to get found, with quieter weekends and nights.
        let daysAgo, start;
        do {
            daysAgo = Math.floor(HISTORY_DAYS * (rand() < 0.5 ? rand() : 1 - Math.sqrt(rand())));
            const hour = clamp(Math.round(14 + 4.5 * normal()), 0, 23);
            start = now - daysAgo * DAY_MS - (new Date(now).getUTCHours() - hour) * 3600000 - Math.floor(rand() * 3600000);
        } while (start > now || (!onSale(daysAgo) && chance([0, 6].includes(new Date(start).getUTCDay()) ? 0.55 : 0.35)));
        const { referrer, mobile, traits } = arrival(daysAgo);
        const path = journey();
        for (let step = 0; step < path.length; step++) {
            const page = path[step];
            const view = planView(page, layoutFor(layouts, page, mobile ? "mobile" : "desktop"), traits);
            // The pictured page stands in for every product; a link to itself points at this visit's own page.
            for (const step of view.steps) if (step.click?.href?.endsWith("/sample")) step.click = { ...step.click, href: page };
            const left = step === 0 && chance(0.06 + 0.1 * (1 - traits.intent));
            let { events, durationMs } = left
                ? bounce(start, view.height, mobile ? 700 : Math.round(clamp(820 + 110 * normal(), 620, 1080)))
                : mobile ? phoneEvents(start, view, traits) : desktopEvents(start, view, traits);
            const count = type => events.filter(e => e.type === type).length;
            docs.push({
                site_key: site.key, session_id: `demo-${v}-${step}`, visitor_id: `demo-visitor-${v}`,
                page: origin + page, device_type: mobile ? "mobile" : "desktop",
                referrer: step === 0 ? referrer : origin + path[step - 1],
                start_time: start, end_time: start + durationMs,
                max_scroll_depth: Math.max(0, ...events.filter(e => e.type === "scroll" || e.type === "page_load").map(e => e.scroll_depth || 0)),
                summary: {
                    duration_ms: Math.round(durationMs), total_events: events.length, mouse_moves: count("mousemove"),
                    cursor_pauses: count("cursor_pause"), clicks: count("click"), scrolls: count("scroll"), taps: count("tap"),
                    attention_pauses: count("attention_pause")
                },
                events
            });
            start += durationMs + between(2000, 8000);
            if (left) break;
            if (view.bought && chance(0.75)) path.push("/cart");
            // Each step past the collection, cart and checkout happens only for those who used the page's button or link.
            if ((page === "/" || page.startsWith("/collections/")) && !view.clicked) path.length = step + 1;
            if (page === "/cart" && view.clicked) path.push("/checkout");
            if (page === "/checkout" && view.clicked) path.push("/checkout/done");
        }
    }

    await Session.deleteMany({ site_key: site.key, session_id: /^demo-/ });
    await require("../src/lib/dayStats").forgetDays(site.key);
    for (let i = 0; i < docs.length; i += 500) await Session.insertMany(docs.slice(i, i + 500));
    // Recorded the way an owner would in Before and after, so the dashboard can line shifts up with it.
    const changes = [["demo-size-guide", "/products/:product", STORY.sizeGuide, "Clearer size guide"],
        ["demo-shipping", "/cart", STORY.shipping, "Shipping cost shown in the cart"],
        ["demo-filters", "/collections/:collection", STORY.filters, "New collection filters"]];
    site.page_changes = [...(site.page_changes || []).filter(c => !changes.some(([id]) => id === c.id)),
        ...changes.map(([id, page, ago, note]) => ({ id, page: origin + page, day: new Date(now - ago * DAY_MS).toISOString().slice(0, 10), note, created_at: new Date() }))];
    const postGroup = `${origin}/journal/:post`;
    if (!(site.goals || []).some(g => g.id === "demo-read")) {
        site.goals = [...(site.goals || []), { id: "demo-read", name: "Read to the end", type: "attention", match: { kind: "end", seconds: 15, depth: 0.8 }, pages: [postGroup], target: null, backfill: "done", created_at: new Date() }];
        site.main_goals = [...(site.main_goals || []).filter(m => m.page !== postGroup), { page: postGroup, goal: "demo-read" }];
    }
    await account.save();
    await rebuildSite(site.key, site.page_groups || []);
    for (const goal of site.goals || []) await backfillGoal(site.key, goal);
    console.log(`Added ${docs.length} demo visits from ${VISITORS} shoppers to ${site.name} (${site.key}).`);
    await mongoose.disconnect();
})().catch(err => {
    console.error(err.message);
    process.exit(1);
});
