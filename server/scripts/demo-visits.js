// How the demo store's shoppers behave, shared by the demo and the large local dataset.
// The story runs on causes only: who arrives, what they can do on the page and how they go about it. No visit is
// given a group or a result, so the analysis has to find the groups and their movement from the events.
// Days before today. All of it falls inside the 90 days an analysis reads, so groups can be seen moving.
const STORY = { filters: 70, shipping: 55, payBroken: [46, 37], sizeGuide: 35, post: 20, gifts: 17, sale: [14, 11] };

// How people go through a page. A view with no motion of its own uses the ordinary one.
const ORDINARY = { move: 0.55, pause: 0.5, span: [900, 3500], step: [150, 450], flick: [250, 600], gap: [90, 350], speed: 1, onward: 0.45,
    thumb: [250, 500], held: [800, 4300], nudge: [150, 400] };
const MOTIONS = {
    // Knows what they came for: a quick, direct visit that stays near the top.
    decider: { ...ORDINARY, move: 0.85, pause: 0.15, span: [500, 1400], speed: 1.7, thumb: [350, 600], held: [500, 1600] },
    // Reads it all, slowly, with the cursor mostly still.
    reader: { ...ORDINARY, move: 0.25, pause: 0.85, span: [2500, 6500], step: [110, 260], flick: [140, 300], speed: 0.6, thumb: [130, 260], held: [3200, 8500], nudge: [110, 250] },
    // Goes back and forth, unable to settle, with the cursor resting near the sizes.
    doubter: { ...ORDINARY, move: 0.3, reach: [640, 860], pause: 0.45, span: [700, 1600], flick: [450, 800], thumb: [300, 500], held: [900, 2600] },
    // Flicks through and moves on.
    browser: { ...ORDINARY, move: 0.2, pause: 0.08, span: [350, 900], step: [500, 900], flick: [700, 1400], gap: [50, 140], speed: 2, onward: 0.9, thumb: [700, 1100], held: [250, 800], nudge: [500, 900] },
    // Buying for someone else: compares the colours, then buys.
    gift: { ...ORDINARY, move: 1, pause: 0.2, span: [400, 1100], speed: 1.4, held: [400, 1300] }
};

// What a visitor is like on a product page. Not sure of their size is the one thing the clearer guide can settle.
function styleFor(t, day, source) {
    if (day <= STORY.gifts && source.includes("mail.") && chance(0.75)) return "gift";
    // Instagram visitors behave the same all along; the post only brings many more of them.
    if (source.includes("instagram") && chance(0.8)) return "browser";
    if (chance(0.45) && !chance(day <= STORY.sizeGuide ? 0.85 : 0.08)) return "doubter";
    return weighted([["decider", 0.25 + 0.5 * t.intent], ["reader", 0.25 + 0.2 * t.patience], ["browser", 0.14 * (1.2 - t.intent)]])[0];
}
const BUYS = { decider: 0.46, reader: 0.3, doubter: 0.06, browser: 0.03, gift: 0.6 };

const PRODUCTS = [
    "ridge-40-pack", "summit-25-daypack", "trailhead-55-pack", "cedar-2-tent", "alpine-ultralight-tent", "basecamp-4-tent",
    "pinecrest-down-jacket", "stormline-rain-shell", "fernwood-fleece", "granite-hiking-boot", "talus-trail-runner",
    "lakeshore-sleeping-bag", "ember-camp-stove", "aspen-trekking-poles", "northwind-headlamp", "riverbend-water-filter",
    "boulder-camp-chair", "spruce-hammock", "glacier-insulated-bottle", "tamarack-merino-socks", "highline-bivy",
    "kestrel-30-pack", "marmot-creek-gaiters", "foxglove-sun-hoodie"
];
const COLLECTIONS = ["hiking-packs", "tents", "jackets", "footwear", "camp-kitchen"];
const POSTS = ["how-to-pick-a-backpack", "first-overnight-hike", "layering-for-shoulder-season", "tent-care-guide", "packing-list-weekend"];
// Referrer, share of visitors, and how much more or less ready to buy they arrive.
const SOURCES = [["https://www.google.com/", 42, 0], ["https://www.instagram.com/", 9, -0.8], ["", 20, 0.5], ["https://www.reddit.com/", 9, -0.3], ["https://mail.google.com/", 11, 0.8]];

let seed = 23;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = list => list[Math.floor(rand() * list.length)];
const weighted = list => { let r = rand() * list.reduce((s, [, w]) => s + w, 0); for (const row of list) if ((r -= row[1]) <= 0) return row; return list[0]; };
const between = (a, b) => a + rand() * (b - a);
const normal = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
const lognormal = sd => Math.exp(sd * normal());
const sigmoid = x => 1 / (1 + Math.exp(-x));
const chance = p => rand() < p;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function visitorTraits(sourceShift, returning) {
    // One shared factor makes ready buyers a little less unsure and a little quicker, as in real shops.
    const shared = normal();
    return {
        intent: sigmoid(0.9 * normal() + 0.5 * shared + sourceShift + (returning ? 0.7 : 0) - 0.3),
        unsure: clamp(0.5 + 0.22 * normal() - 0.12 * shared - (returning ? 0.15 : 0), 0, 1),
        patience: lognormal(0.45),
        speed: lognormal(0.35)
    };
}

// Who turns up on a given day and how they'll go about it. `phone` is the site's ordinary share of phones.
function arrival(day, phone = 0.4) {
    const fromPost = day <= STORY.post && chance(0.6);
    const forGift = !fromPost && day <= STORY.gifts && chance(0.5);
    const mobile = chance(fromPost ? Math.max(phone, 0.85) : phone);
    const [referrer, , shift] = fromPost ? SOURCES[1] : forGift ? SOURCES[4] : weighted(SOURCES);
    const traits = visitorTraits(shift, chance(0.18));
    Object.assign(traits, { day, device: mobile ? "mobile" : "desktop", instagram: referrer.includes("instagram") });
    traits.style = styleFor(traits, day, referrer);
    return { referrer, mobile, traits };
}
const onSale = day => day <= STORY.sale[0] && day >= STORY.sale[1];

function journey() {
    const product = pick(PRODUCTS);
    const r = rand();
    if (r < 0.12) return ["/journal/" + pick(POSTS), "/products/" + product];
    if (r < 0.32) return ["/products/" + product];
    // How far this gets is decided page by page, by whether they used the page's button or link.
    return ["/", "/collections/" + pick(COLLECTIONS), "/products/" + product];
}

const layoutFor = (layouts, page, device) => {
    const key = ["/products/", "/collections/", "/journal/"].find(prefix => page.startsWith(prefix));
    const names = { "/products/": "/products/:product", "/collections/": "/collections/:collection", "/journal/": "/journal/:post" };
    return layouts[`${key ? names[key] : page}|${device}`];
};
const find = (layout, text) => layout.elements.find(e => e.text && e.text.startsWith(text));
const targetOf = el => ({ tag: el.tag, id: el.id, text: el.text, href: el.href });

// Ways of going through the other pages, and how common each is. What the store changed shifts the mix.
const PAGE_STYLES = {
    home: () => [["shopper", 0.45], ["explorer", 0.4], ["browser", 0.15]],
    collections: t => (t.day <= STORY.filters ? [["chooser", 0.18], ["filterer", 0.42], ["reader", 0.15], ["browser", 0.25]] : [["chooser", 0.5], ["filterer", 0.12], ["reader", 0.23], ["browser", 0.15]]),
    journal: () => [["reader", 0.5], ["browser", 0.3], ["shopper", 0.2]],
    cart: t => (t.day <= STORY.shipping ? [["decider", 0.72], ["doubter", 0.1], ["browser", 0.18]] : [["decider", 0.4], ["doubter", 0.45], ["browser", 0.15]]),
    checkout: () => [["decider", 0.65], ["reader", 0.35]]
};
// How often each way ends in using the page's main button or link.
const ACTS = {
    home: { shopper: 0.85, explorer: 0.3, browser: 0.05 },
    collections: { chooser: 0.85, filterer: 0.6, reader: 0.45, browser: 0.08 },
    journal: { reader: 0.3, browser: 0.04, shopper: 0.75 },
    cart: { decider: 0.92, doubter: 0.45, browser: 0.05 },
    checkout: { decider: 0.94, reader: 0.75 }
};

const button = (height, text) => ({ tag: "BUTTON", id: null, text, href: null, top: height * 0.4, height: 40, left: 400, width: 300 });

// Positions are page pixels.
function planView(page, layout, t) {
    const kind = page === "/" ? "home" : page.split("/")[1];
    if (layout && kind === "products") return productView(layout, layout.sections.at(-1)?.bottom || 2000, t);
    const height = layout?.sections.at(-1)?.bottom || 2000;
    if (!PAGE_STYLES[kind] || page === "/checkout/done") return { steps: [{ read: [0, height * between(0.4, 1)], secs: 4 + 8 * t.patience * rand() }], height, bought: false, clicked: false };
    const style = t.instagram && chance(0.8) ? "browser" : weighted(PAGE_STYLES[kind](t))[0];
    const act = ACTS[kind][style] ?? 0.05;
    const clicked = chance(clamp(act * (0.7 + 0.65 * t.intent), 0, 0.97));
    const sections = layout?.sections || [{ top: 0, bottom: height }];
    const elements = layout?.elements || [];
    const steps = [];
    const look = (section, from, to) => { if (section) steps.push({ read: [section.top, section.bottom], secs: between(from, to) * (0.7 + 0.3 * t.patience) }); };
    const main = kind === "home" ? find(layout || { elements }, "Shop hiking packs")
        : kind === "collections" ? pick(elements.filter(e => e.href?.startsWith("/products/")))
        : find(layout || { elements }, kind === "cart" ? "Checkout" : kind === "checkout" ? "Pay now" : "Shop the gear") || button(height, kind === "cart" ? "Checkout" : kind === "checkout" ? "Pay now" : "Shop the gear");

    if (style === "browser") {
        look(sections[0], 1, 2.5);
        look(sections.at(-1), 1.5, 4);
    } else if (style === "shopper" || style === "chooser" || style === "decider") {
        look(sections[0], 2, 5);
    } else if (style === "filterer") {
        look(sections[0], 3, 6);
        const filters = elements.filter(e => e.tag === "BUTTON");
        for (let i = 2 + Math.floor(rand() * 3); i > 0 && filters.length; i--) { steps.push({ click: pick(filters) }); look(sections[0], 1, 3); }
    } else if (style === "doubter") {
        // Hunting for what shipping will cost before going on.
        for (let again = 2 + Math.floor(rand() * 3); again > 0; again--) { look(sections.at(-1), 2, 5); look(sections[0], 2, 4); look(sections[1], 3, 6); }
    } else {
        for (const section of sections) look(section, kind === "checkout" ? 5 : 6, kind === "journal" ? 18 : 12);
    }
    // For a few days the pay button did nothing on desktop, so people pressed it again and again.
    const broken = kind === "checkout" && t.device === "desktop" && t.day <= STORY.payBroken[0] && t.day >= STORY.payBroken[1] && chance(0.85);
    if (clicked && main) steps.push({ click: main, dead: broken, rage: broken });
    const motion = { shopper: "decider", chooser: "decider", filterer: "gift", explorer: "reader" }[style] || style;
    return { steps, height, bought: false, clicked: clicked && !!main && !broken, motion: MOTIONS[motion] };
}

function productView(layout, height, t) {
    const { sections, elements } = layout;
    const [top, details, reviews, others] = sections;
    const style = t.style;
    const steps = [];
    const look = (section, from, to) => { if (section) steps.push({ read: [section.top, section.bottom], secs: between(from, to) * (0.7 + 0.3 * t.patience) }); };
    const colours = elements.filter(e => e.text?.startsWith("Colour:"));
    const colour = () => { if (colours.length) steps.push({ click: pick(colours) }); };
    // The photo looks like it should zoom but doesn't; some click it, and a few click again when nothing happens.
    const photo = layout.media?.[0];
    const tryPhoto = () => { if (photo && chance(0.06 + 0.12 * t.unsure)) steps.push({ click: { tag: "DIV", id: null, text: null, href: null, ...photo }, dead: true, rage: chance(0.3) }); };
    const onward = () => {
        const links = others ? elements.filter(e => e.top >= others.top && e.href) : [];
        if (links.length) steps.push({ click: pick(links) });
    };
    const bought = chance(clamp(BUYS[style] * (0.4 + 1.3 * t.intent), 0, 0.92));
    const add = wait => { if (bought) steps.push({ wait, click: find(layout, "Add to cart") }); };

    if (style === "decider") {
        look(top, 3, 7);
        tryPhoto();
        if (chance(0.3)) colour();
        add(between(0.2, 0.7));
    } else if (style === "gift") {
        look(top, 3, 6);
        for (let i = 4 + Math.floor(rand() * 4); i > 0; i--) colour();
        add(between(0.2, 0.6));
    } else if (style === "reader") {
        look(top, 7, 14);
        tryPhoto();
        look(details, 9, 18);
        look(reviews, 16, 34);
        if (chance(0.3)) look(others, 5, 10);
        add(between(1, 2.5));
    } else if (style === "doubter") {
        look(top, 4, 8);
        tryPhoto();
        for (let again = 4 + Math.floor(rand() * 3); again > 0; again--) {
            look(reviews, 1.5, 4);
            look(top, 1, 3);
            if (chance(0.3)) steps.push({ click: find(layout, "Size guide") });
        }
        if (chance(0.4)) look(details, 3, 8);
        add(between(2.5, 6));
    } else {
        look(top, 1, 2.5);
        look(others, 2, 5);
        if (chance(0.25)) look(top, 1, 2);
        if (chance(0.5)) onward();
        add(between(0.2, 0.8));
    }
    return { steps: steps.filter(step => !("click" in step) || step.click), height, bought, motion: MOTIONS[style] };
}

function desktopEvents(start, view, t) {
    const viewport = Math.round(clamp(820 + 110 * normal(), 620, 1080));
    const { height } = view;
    const m = view.motion || ORDINARY, speed = t.speed * m.speed;
    const events = [{ type: "page_load", scroll_depth: Math.min(1, viewport / height), page_height: height, viewport_height: viewport, measured: true, timestamp: start }];
    let now = start + 300 + 900 * rand(), y = 0, cx = between(300, 900), cy = between(150, viewport - 150);
    const scrollTo = target => {
        target = clamp(Math.round(target), 0, Math.max(0, height - viewport));
        const bursts = Math.max(1, Math.round(Math.abs(target - y) / between(...m.flick)));
        for (let i = 1; i <= bursts && target !== y; i++) {
            const to = Math.round(y + (target - y) * (i / bursts));
            now += between(...m.gap);
            events.push({ type: "scroll", from: y, to, delta: to - y, scroll_depth: Math.min(1, (to + viewport) / height), page_height: height, viewport_height: viewport, timestamp: Math.round(now) });
            y = to;
        }
    };
    let movedAt = 0;
    const move = (tx, ty, ms) => {
        const n = Math.max(2, Math.round(ms / 80));
        for (let i = 1; i <= n; i++) {
            cx += (tx - cx) / (n - i + 1) + 6 * normal();
            cy += (ty - cy) / (n - i + 1) + 6 * normal();
            now += ms / n;
            events.push({ type: "mousemove", x: Math.round(clamp(cx, 2, 1278)), y: Math.round(clamp(cy, 2, viewport - 2)), py: Math.round(y + clamp(cy, 2, viewport - 2)), delta_t: Math.round(ms / n), timestamp: Math.round(now) });
        }
        movedAt = now;
    };
    const pause = ms => {
        events.push({ type: "cursor_pause", duration: Math.round(ms), x: Math.round(cx), y: Math.round(cy), py: Math.round(y + cy), timestamp: Math.round(now) });
        now += ms;
    };
    for (const step of view.steps) {
        if (step.read) {
            const [from, to] = step.read;
            let left = step.secs * 1000;
            scrollTo(from - 40);
            while (left > 0) {
                const span = Math.min(left, between(...m.span));
                if (chance(m.move)) move(between(...(m.reach || [200, 1000])), m.reach ? between(viewport * 0.35, viewport * 0.6) : between(80, viewport - 80), span * 0.4 / speed);
                if (chance(m.pause)) pause(span * 0.6); else now += span * 0.6;
                left -= span;
                if (y + viewport < to && chance(m.onward)) scrollTo(y + between(...m.step));
            }
        }
        if (step.click) {
            const el = step.click;
            scrollTo(el.top - between(0.25, 0.6) * viewport);
            const ex = el.left + el.width * between(0.2, 0.8), ey = el.top - y + el.height * between(0.3, 0.7);
            move(ex, ey, (350 + Math.hypot(ex - cx, ey - cy) * 0.9) / speed);
            pause((step.wait || 0.2 + 0.8 * rand()) * 1000);
            for (let i = 0; i < (step.rage ? 3 + Math.floor(rand() * 3) : 1); i++) {
                events.push({ type: "click", tag: el.tag, id: el.id, text: el.text, still: Math.round(now - movedAt), target: step.dead ? null : targetOf(el), x: Math.round(cx + 4 * normal()), y: Math.round(cy + 4 * normal()), py: Math.round(y + cy), timestamp: Math.round(now) });
                now += 150 + 250 * rand();
            }
        }
    }
    if (chance(0.08)) now += between(20000, 120000);
    now += 500 + 3000 * rand();
    return { events, durationMs: now - start };
}

function phoneEvents(start, view, t) {
    const viewport = Math.round(clamp(700 + 50 * normal(), 600, 800));
    const { height } = view;
    const events = [{ type: "page_load", scroll_depth: Math.min(1, viewport / height), page_height: height, viewport_height: viewport, measured: true, timestamp: start }];
    const m = view.motion || ORDINARY;
    let now = start + 400 + 1200 * rand(), y = 0;
    const scrollTo = target => {
        target = clamp(Math.round(target), 0, Math.max(0, height - viewport));
        while (target !== y) {
            const to = Math.abs(target - y) < m.thumb[1] ? target : Math.round(y + Math.sign(target - y) * between(...m.thumb));
            now += between(...m.gap) + 30;
            events.push({ type: "scroll", from: y, to, delta: to - y, scroll_depth: Math.min(1, (to + viewport) / height), page_height: height, viewport_height: viewport, timestamp: Math.round(now) });
            y = to;
        }
    };
    for (const step of view.steps) {
        if (step.read) {
            scrollTo(step.read[0]);
            let left = step.secs * 1000;
            while (left > 0) {
                const ms = Math.min(left, between(...m.held));
                events.push({ type: "attention_pause", duration: Math.round(ms), ended_by: "scroll", viewport_midpoint: y + viewport / 2, page_height: height, viewport_height: viewport, timestamp: Math.round(now) });
                now += ms + 300;
                left -= ms;
                if (y + viewport < step.read[1] && chance(0.6)) scrollTo(y + between(...m.nudge));
            }
        }
        if (step.click) {
            scrollTo(step.click.top - 250);
            now += (step.wait || 0.3 + rand()) * 1000;
            const el = step.click;
            const x = Math.round(el.left + el.width * between(0.2, 0.8)), ty = Math.round(clamp(el.top + el.height * between(0.3, 0.7) - y, 40, viewport - 40));
            for (let i = 0; i < (step.rage ? 3 + Math.floor(rand() * 3) : 1); i++) {
                events.push({ type: "tap", tag: el.tag, id: el.id, text: el.text, target: step.dead ? null : targetOf(el), x, y: ty, scroll_depth: Math.min(1, (y + viewport) / height), viewport_midpoint: y + viewport / 2, page_height: height, viewport_height: viewport, timestamp: Math.round(now) });
                now += 200 + 250 * rand();
            }
        }
    }
    now += 500 + 2500 * rand();
    return { events, durationMs: now - start };
}

// A visit that leaves within seconds, without scrolling: what a mistaken click or a bot looks like.
const bounce = (start, height, viewport) => ({
    events: [{ type: "page_load", scroll_depth: Math.min(1, viewport / height), page_height: height, viewport_height: viewport, measured: true, timestamp: start }],
    durationMs: between(2, 9) * 1000
});

function reseed(value) {
    seed = value;
}

module.exports = {
    STORY, SOURCES, arrival, onSale, styleFor, reseed, rand, pick, weighted, between, normal, lognormal, sigmoid, chance, clamp,
    visitorTraits, journey, layoutFor, find, targetOf, planView, desktopEvents, phoneEvents, bounce
};
