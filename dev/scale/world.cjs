// What the large dataset holds: the sites, their pages, and what changes over the six months.
// Changes are mechanisms in how people behave, never written-in results.
const shop = require("../../server/scripts/demo-visits");

const { rand, pick, chance, onSale } = shop;

const HISTORY_DAYS = 180;
const { STORY } = shop;
const BOT_DAY = 60;

const words = ["ridge", "summit", "cedar", "alpine", "basecamp", "pinecrest", "stormline", "fernwood", "granite", "talus", "lakeshore", "ember", "aspen", "northwind", "riverbend", "boulder", "spruce", "glacier", "tamarack", "highline"];
const things = ["pack", "daypack", "tent", "jacket", "shell", "fleece", "boot", "runner", "bag", "stove", "poles", "headlamp", "filter", "chair", "hammock", "bottle", "socks", "bivy", "gaiters", "hoodie"];
const slug = n => `${words[n % words.length]}-${things[Math.floor(n / words.length) % things.length]}-${n}`;
// A few addresses get most visits and most get a handful.
const popular = size => Math.min(size - 1, Math.floor(Math.pow(size, rand()) - 1));

const product = () => "/products/" + slug(popular(40000));
const COLLECTIONS = ["hiking-packs", "hiking-packs-2", "tents", "jackets", "footwear", "camp-kitchen", ...Array.from({ length: 200 }, (_, i) => `${words[i % words.length]}-edit-${i}`)];
const collection = () => "/collections/" + COLLECTIONS[popular(COLLECTIONS.length)];
const post = () => "/journal/" + `${slug(popular(2000))}-field-notes`;
const help = () => "/help/" + pick(["returns", "sizing", "shipping", "repairs", "warranty", "tracking", "gift-cards", "stores"]);
const brand = () => "/brands/" + words[popular(words.length)];
const ODD = [
    "/other", "/left", "/search", "/account", "/wishlist",
    "/guides/complete-guide-to-choosing-your-first-multi-day-backpacking-kit-for-wet-weather",
    "/guides/complete-guide-to-choosing-your-first-multi-day-backpacking-kit-for-cold-weather",
    "/sale/index", "/about/index", "/stores/index"
];

const PLAIN = {
    "/cart": [1300, "Checkout"], "/checkout": [1500, "Pay now"], "/checkout/done": [900, "Keep shopping"],
    "/journal": [3200, "Shop the gear"], "/help": [2400, "Contact us"], "/brands": [2600, "Shop the brand"]
};

// Where a visit starts and where it can go from there.
function flagshipStart() {
    const r = rand();
    if (r < 0.30) return "/";
    if (r < 0.55) return product();
    if (r < 0.66) return post();
    if (r < 0.78) return collection();
    if (r < 0.84) return brand();
    if (r < 0.88) return help();
    return pick(ODD);
}

function flagshipNext(page, view, t, day) {
    const on = p => chance(p);
    if (page === "/") return view.clicked ? collection() : on(0.15) ? product() : on(0.1) ? "/search" : null;
    if (page.startsWith("/collections/")) return view.clicked ? product() : on(0.2) ? collection() : null;
    if (page.startsWith("/products/")) return view.bought && on(0.85) ? "/cart" : on(0.2) ? product() : on(0.15) ? collection() : on(0.05) ? help() : null;
    if (page === "/cart") return view.clicked ? "/checkout" : on(0.2) ? product() : null;
    if (page === "/checkout") return view.clicked ? "/checkout/done" : null;
    if (page === "/checkout/done") return on(0.1) ? "/" : null;
    if (page.startsWith("/journal/")) return on(0.2 + 0.3 * t.intent) ? product() : on(0.1) ? post() : null;
    if (page.startsWith("/brands/")) return on(0.5) ? product() : null;
    return on(0.3) ? "/" : on(0.2) ? product() : null;
}

const GROUPS = ["/products/:product", "/collections/:collection", "/journal/:post", "/help/:topic"];
const at = (origin, path) => origin + path;

function flagshipSettings(origin) {
    const PRODUCT = at(origin, "/products/:product"), POST = at(origin, "/journal/:post"), HOME = at(origin, "/"), CHECKOUT = at(origin, "/checkout");
    const day = ago => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
    const now = new Date();
    const goal = (id, name, type, match, pages, target = null) => ({ id, name, type, match, pages, target, backfill: "done", created_at: now });
    return {
        page_groups: GROUPS,
        goals: [
            goal("scale-cart", "Added to cart", "click", { text: "Add to cart", tag: "BUTTON" }, [PRODUCT], 0.3),
            goal("scale-shop", "Shop hiking packs", "click", { text: "Shop hiking packs" }, [HOME]),
            goal("scale-pay", "Paid", "page", { page: at(origin, "/checkout/done") }, [CHECKOUT], 0.85),
            goal("scale-order", "Order placed", "page", { page: at(origin, "/checkout/done") }, [PRODUCT, at(origin, "/cart")], 0.1),
            goal("scale-signup", "Newsletter signup", "form", { id: "newsletter" }, [POST]),
            goal("scale-read", "Read to the end", "attention", { kind: "end", seconds: 15, depth: 0.8 }, [POST])
        ],
        main_goals: [{ page: PRODUCT, goal: "scale-cart" }, { page: HOME, goal: "scale-shop" }, { page: CHECKOUT, goal: "scale-pay" }, { page: POST, goal: "scale-read" }],
        paths: [
            { id: "scale-buying", name: "Buying", steps: [PRODUCT, at(origin, "/cart"), CHECKOUT, at(origin, "/checkout/done")], created_at: now },
            { id: "scale-research", name: "Read, then buy", steps: [POST, PRODUCT, at(origin, "/cart")], created_at: now },
            { id: "scale-browse", name: "Browse from home", steps: [HOME, at(origin, "/collections/:collection"), PRODUCT, at(origin, "/cart"), CHECKOUT], created_at: now }
        ],
        page_changes: [
            ["scale-size", PRODUCT, STORY.sizeGuide, "Clearer size guide"],
            ["scale-ship", at(origin, "/cart"), STORY.shipping, "Shipping cost shown in the cart"],
            ["scale-filters", at(origin, "/collections/:collection"), STORY.filters, "New collection filters"]
        ].map(([id, page, ago, note]) => ({ id, page, day: day(ago), note, created_at: now }))
    };
}

function blogSettings(origin) {
    const all = flagshipSettings(origin), post = `${origin}/journal/:post`;
    return {
        page_groups: GROUPS,
        goals: all.goals.filter(g => g.id === "scale-read" || g.id === "scale-signup"),
        main_goals: all.main_goals.filter(m => m.page === post)
    };
}

// visits: page views over the whole history. kind picks how people move; the quiet sites are states the dashboard has to cope with.
const SITES = [
    { key: "tt_demo_morrowpine", name: "Morrowpine Outfitters", host: "morrowpine.example", visits: 9000000, days: HISTORY_DAYS, kind: "shop", phone: 0.55, shots: true },
    { key: "tt_scale_journal", name: "Morrowpine Journal", host: "journal.morrowpine.example", visits: 400000, days: HISTORY_DAYS, kind: "blog", phone: 0.6 },
    { key: "tt_scale_trade", name: "Morrowpine Trade", host: "trade.morrowpine.example", visits: 60000, days: HISTORY_DAYS, kind: "shop", phone: 0.02, shots: true },
    { key: "tt_scale_popup", name: "Summer pop-up", host: "popup.morrowpine.example", visits: 8000, days: 40, kind: "shop", phone: 1, shots: true },
    { key: "tt_scale_repair", name: "Repair bench", host: "repairs.morrowpine.example", visits: 300, days: HISTORY_DAYS, kind: "quiet", phone: 0.5 },
    { key: "tt_scale_new", name: "Opened this week", host: "new.morrowpine.example", visits: 25, days: 3, kind: "quiet", phone: 0.5 },
    { key: "tt_scale_empty", name: "Not installed yet", host: "empty.morrowpine.example", visits: 0, days: 1, kind: "quiet", phone: 0.5 }
];
// Other customers sharing the database, so queries and jobs that aren't scoped to one site have to work through them.
const OTHERS = { accounts: 2000, visits: 400, days: 90 };

function start(site) {
    if (site.kind === "blog") return chance(0.1) ? "/" : post();
    if (site.kind === "quiet") return chance(0.6) ? "/" : "/help/repairs";
    return flagshipStart();
}

function next(site, page, view, t, day) {
    if (site.kind === "blog") return chance(0.25) ? post() : null;
    if (site.kind === "quiet") return chance(0.2) ? "/help/repairs" : null;
    return flagshipNext(page, view, t, day);
}

// How busy a day is compared with an ordinary one.
function dayWeight(day, days, weekday) {
    const growth = 0.45 + 0.55 * (1 - day / days);
    return growth * ([0, 6].includes(weekday) ? 0.75 : 1) * (onSale(day) ? 2.4 : 1) * (day === BOT_DAY ? 1.6 : 1);
}

module.exports = { HISTORY_DAYS, STORY, BOT_DAY, SITES, OTHERS, GROUPS, PLAIN, start, next, dayWeight, flagshipSettings, blogSettings };
