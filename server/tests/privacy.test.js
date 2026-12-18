const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { maskText, maskId, maskPath, cleanUrl, cleanDestination, cleanEvent, cleanEvents, storedClickLabel, maskForModel } = require("../src/lib/privacy");
const { groupPage } = require("../src/lib/pageGroups");
const { clickMatches, formMatches } = require("../src/lib/goals");
const { safeToOpen } = require("../src/lib/pageShots");
const { cleanSummary, visitTime } = require("../src/lib/tracking");

function trackerRules() {
    const source = fs.readFileSync(path.join(__dirname, "..", "..", "client", "tracker.js"), "utf8");
    const rules = source.slice(source.indexOf("const EMAIL ="), source.indexOf("// Ignore query strings"));
    return vm.runInNewContext(`(() => { ${rules}; return { mask, maskPath }; })()`);
}

const SECRET_PATHS = [
    ["/users/jane.doe@example.com", "/users/:email"],
    ["/users/jane.doe%40example.com/orders", "/users/:email/orders"],
    ["/reset/a8Fk29xQ", "/reset/:token"],
    ["/accounts/password/reset/MQ/c4z-9f0aa1", "/accounts/password/reset/:token/:token"],
    ["/invite/123456", "/invite/:token"],
    ["/verify-email/Zx81-kq", "/verify-email/:token"],
    ["/share/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", "/share/:token"],
    ["/d/4f3c2b1a0e9d8c7b6a5f4e3d2c1b0a99", "/d/:token"],
    ["/cb/access_token=abc123", "/cb/:token"],
    ["/app/#/invite/9f8e7d", "/app/#/invite/:token"],
    ["/confirm/XkQpLmNzRw", "/confirm/:token"],
    ["/u/patrick.o'brien@mail.example", "/u/:email"],
    ["/u/zo%C3%AB.smith@mail.example", "/u/:email"],
    ["/avatars/jane@example.com.png", "/avatars/:email"],
    ["/u/jane@example.com-edit", "/u/:email"],
    ["/u/jane%40163.com_2", "/u/:email"]
];

const ORDINARY_PATHS = [
    "/", "/pricing", "/products/ridge-40-pack", "/products/iphone15pro", "/blog/how-to-reset-your-password", "/docs/password/policies",
    "/verify/account", "/sets/base1/cards/4", "/orders/10293", "/items/64f1a2b3c4d5e6f7a8b9c0d1", "/p/123e4567-e89b-12d3-a456-426614174000",
    "/packages/react@18.2.0", "/@sam", "/app/#/settings", "/journal/the-10-best-hiking-trails-in-new-brunswick-for-autumn-2026",
    "/My-Great-Post-About-iPhone15-Pro-Max-Camera-Review", "/products/:product", "/fr/caf%C3%A9",
    "/products/hockeyjersey-red", "/products/turkeyjerky-original", "/products/moneyjar-ceramic", "/travel/eyjafjallajokull", "/MoneyJournalWeekly",
    "/confirmation/order-complete.html", "/unsubscribe/success.html", "/verify/Email", "/token/USDC", "/gear/recovery/Foam-Roller",
    "/gear/recovery/foam-roller-2", "/confirmation/r%C3%A9ussie", "/confirmation/OrderComplete", "/verify/step-2", "/password/forgot",
    "/packages/react@next", "/classes/yoga@home", "/img/logo@2x.png", "/img/icon@3x.webp", "/js/app@1.min.js", "/js/vue@3.4.21.min.js"
];

test("addresses lose emails and tokens", () => {
    for (const [from, to] of SECRET_PATHS) {
        assert.equal(maskPath(from), to, from);
        assert.equal(maskPath(to), to, `${to} twice`);
    }
});

test("ordinary addresses are left alone", () => {
    for (const address of ORDINARY_PATHS) assert.equal(maskPath(address), address, address);
});

test("a masked page stays in the group its ID was in, and regrouping is stable", () => {
    const raw = "https://app.example/d/4f3c2b1a0e9d8c7b6a5f4e3d2c1b0a99";
    const stored = groupPage(cleanUrl(raw));
    assert.equal(stored.page, groupPage(raw).page);
    assert.equal(stored.path, "/d/:token");
    assert.deepEqual(groupPage(`https://app.example${stored.path}`), stored);
});

test("addresses are http(s) only, without queries or credentials", () => {
    assert.equal(cleanUrl("https://user:pass@shop.example/p?email=a@b.example#top"), "https://shop.example/p");
    for (const bad of ["not a url?secret=1", "javascript:alert(1)", {}, null]) assert.equal(cleanUrl(bad), null);
    for (const ok of ["mailto:", "tel:", "docs.example.co.uk", "localhost:3000"]) assert.equal(cleanDestination(ok), ok);
    for (const bad of ["mailto:jane@example.com", "tel:+15065550199", "some typed words"]) assert.equal(cleanDestination(bad), null);
    assert.equal(cleanDestination("/reset/k29Qx?next=/home"), "/reset/:token");
});

test("labels lose emails, tokens and long numbers but keep normal wording", () => {
    assert.equal(maskText("Email jane@example.com"), "Email [email]");
    assert.equal(maskText("Email patrick.o'brien@mail.example"), "Email [email]");
    assert.equal(maskText("Email zoë.smith@mail.example"), "Email [email]");
    assert.equal(maskText("Email jane@\nmail.example"), "Email [email]");
    assert.equal(maskText("Card 4242 4242 4242 4242"), "Card [number]");
    assert.equal(maskText("  Add   to cart\n"), "Add to cart");
    for (const label of ["Follow @morrowpine", "2 packs @ $189", "Call 1-800-555-0199", "Kestrel 30 Pack $149"]) assert.equal(maskText(label), label);
    assert.doesNotMatch(maskText(`${"x ".repeat(36)}jane.doe@example.com`), /jane/);
    assert.equal(maskId("buy-1734412345678"), "buy-1734412345678");
});

test("an email is masked whatever is written straight after it", () => {
    const browser = trackerRules();
    const after = ["", ".png", ".2", "-row", "_delete", ...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))];
    for (const end of after) {
        for (const masked of [maskText(`Share jane@example.com${end}`), maskId(`row-jane@example.com${end}`), browser.mask(`row-jane@example.com${end}`)]) assert.doesNotMatch(masked, /jane/, end);
    }
});

test("long numbers are masked with dots between them too", () => {
    assert.equal(maskText("Card 4242.4242.4242.4242"), "Card [number]");
    assert.equal(maskText("Version 18.2.0, $1,299.00"), "Version 18.2.0, $1,299.00");
});

test("a forged path of broken escapes doesn't throw once for each segment", t => {
    const decode = t.mock.method(global, "decodeURIComponent");
    maskPath("/%".repeat(250));
    assert.equal(decode.mock.calls.filter(call => call.error).length, 0);
    assert.equal(maskPath("/reset/%FF%FE%FA9"), "/reset/:token");
});

test("a forged batch can't turn into a logged error", async () => {
    const handle = require("../src/routes/collect").stack.find(layer => layer.route?.path === "/collect").route.stack[0].handle;
    const odd = { toString: 1, valueOf: 1 };
    for (const body of [{ key: odd, session_id: "a" }, { key: "tt_test", session_id: odd }]) {
        let status;
        await handle({ ip: "192.0.2.1", headers: {}, body, get: () => "Mozilla/5.0" }, { sendStatus: code => { status = code; } });
        assert.equal(status, 204);
    }
    assert.equal(cleanSummary({ clicks: odd }).clicks, 0);
    assert.equal(visitTime(odd, 1000), 1000);
});

test("events are rebuilt from known fields", () => {
    const stored = cleanEvent({ type: "click", tag: "BUTTON", id: "buy", text: "typed secret", page: "/reset/secret", value: "typed secret", x: 4, y: "typed secret",
        timestamp: 9, target: { tag: "BUTTON", id: "buy", text: "Buy now", href: null, html: "typed secret" } });
    assert.deepEqual(stored, { type: "click", timestamp: 9, x: 4, tag: "BUTTON", id: "buy", target: { tag: "BUTTON", id: "buy", text: "Buy now", href: null } });
    assert.equal(cleanEvent({ type: "keystroke", text: "secret" }), null);
    assert.equal(cleanEvent({ type: "click", target: { tag: "LABEL", text: "I have diabetes" } }).target.text, null);
    assert.equal(cleanEvent({ type: "click", target: { tag: "A", text: { $gt: "" } } }).target.text, null);
    assert.deepEqual(cleanEvent({ type: "form_submit", form: { id: {}, name: "signup", action: "/invite/8f7a" } }).form, { id: null, name: "signup", action: "/invite/:token" });
});

test("cached older trackers never get their text, IDs or links stored, and goals can still match them", () => {
    const sent = { type: "click", tag: "SPAN", id: "typed-id", classes: null, text: "Buy now", target: { tag: "BUTTON", id: "typed-id", text: "Buy now", href: "/typed" } };
    const stored = cleanEvent(sent);
    assert.equal(stored.text, undefined);
    assert.equal(stored.id, null);
    assert.deepEqual(stored.target, { tag: "BUTTON", id: null, text: null, href: null });
    assert.equal(clickMatches({ type: "click", match: { text: "Buy now" } }, sent), true);
});

test("one batch can only name so many clicks", () => {
    const events = cleanEvents(Array.from({ length: 70 }, () => ({ type: "click", target: { tag: "BUTTON", text: "Buy" } })));
    assert.equal(events.length, 70);
    assert.equal(events.filter(event => event.target).length, 60);
});

test("masking never makes one goal count another's clicks", () => {
    const click = target => ({ type: "click", target });
    assert.equal(clickMatches({ type: "click", match: { text: "Email sales@shop.example" } }, click({ tag: "A", text: "Email [email]" })), false);
    assert.equal(clickMatches({ type: "click", match: { href: "/invite/team2026" } }, click({ tag: "A", href: "/invite/:token" })), false);
    assert.equal(clickMatches({ type: "click", match: { id: "buy-1734412345678" } }, click({ tag: "A", id: "buy-1734412349999" })), false);
    assert.equal(clickMatches({ type: "click", match: { text: "Email [email]" } }, click({ tag: "A", text: "Email [email]" })), true);
    assert.equal(formMatches({ type: "form", match: { action: "/confirm/abc123" } }, { type: "form_submit", form: { action: "/confirm/:token" } }), false);
});

test("older event formats only show a button or link's own label", () => {
    assert.equal(storedClickLabel({ tag: "DIV", target: null, text: "typed secret" }), null);
    assert.equal(storedClickLabel({ tag: "BUTTON", target: null, text: "typed secret" }), null);
    assert.equal(storedClickLabel({ tag: "LABEL", target: { tag: "LABEL", text: "typed secret" } }), null);
    assert.equal(storedClickLabel({ tag: "INPUT", classes: null, target: { tag: "INPUT", text: "typed secret" } }), null);
    assert.equal(storedClickLabel({ tag: "BUTTON", text: "Refresh" }), "Refresh");
    assert.equal(storedClickLabel({ tag: "INPUT", target: { tag: "INPUT", text: "Subscribe now" } }), "Subscribe now");
});

test("what Ask sends to the model is masked again", () => {
    const sent = maskForModel({ page: "https://a.example/reset/k29Qx", moves: "https://a.example/ -> https://a.example/u/jane@b.example", label: "Email jane@b.example", n: 4, day: "2026-12-17" });
    assert.deepEqual(sent, { page: "https://a.example/reset/:token", moves: "https://a.example/ -> https://a.example/u/:email", label: "Email [email]", n: 4, day: "2026-12-17" });
});

test("secrets inside sentences are masked for Ask", () => {
    assert.equal(maskForModel("clicks /invite/team2026x9"), "clicks /invite/:token");
    assert.equal(maskForModel("goes on to https://a.example/reset/k29Qx"), "goes on to https://a.example/reset/:token");
});

test("a label cut short mid-email doesn't show the start of it", () => {
    assert.equal(storedClickLabel({ tag: "A", text: "Email fake.person@exam" }), "Email [email]");
});

test("analyses without checked labels don't show click labels", () => {
    const { scrubSavedAnalysis } = require("../src/lib/privacy");
    const patterns = () => ({ patterns: [{ fact: "Clicked “typed secret”" }, { fact: "Came from Google" }], early: [{ fact: "Clicked “typed secret”" }, { fact: "Came from Bing" }], levers: { 0: { fact: "Clicked “typed secret”" } } });
    const saved = scrubSavedAnalysis({ clusters: [{ id: 0, top_clicks: [{ text: "typed secret", href: "/cart", id: "typed-secret", share: 0.4 }] }], click_summary: [{ text: "typed secret" }],
        goal_patterns: patterns(), mobile: { clusters: [], goal_patterns: patterns() } });
    assert.doesNotMatch(JSON.stringify(saved), /typed/);
    assert.equal(saved.clusters[0].top_clicks[0].href, "/cart");
    assert.equal(saved.goal_patterns.patterns.length, 1);
    assert.equal(saved.goal_patterns.early.length, 1);
    const fresh = { labels_checked: true, clusters: [{ id: 0, top_clicks: [{ text: "Size guide" }] }] };
    assert.equal(scrubSavedAnalysis(fresh).clusters[0].top_clicks[0].text, "Size guide");
});

test("page pictures never open an address with a secret in it", () => {
    for (const bad of ["https://a.example/reset/k29Qx", "https://a.example/d/:token", "https://a.example/#/invite/9f8e7d", "https://a.example/u/jane@b.example"]) assert.equal(safeToOpen(bad), false, bad);
    for (const ok of ["https://a.example/", "https://a.example/products/tent", "https://a.example/#/settings"]) assert.equal(safeToOpen(ok), true, ok);
});

test("the tracker's first pass never masks something the server would keep", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "..", "client", "tracker.js"), "utf8");
    assert.doesNotMatch(source, /\\p\{/, "Unicode property escapes break older browsers");
    const browser = trackerRules();
    for (const [from, to] of SECRET_PATHS) assert.equal(maskPath(browser.maskPath(from)), to, from);
    for (const address of ORDINARY_PATHS) assert.equal(browser.maskPath(address), address, address);
    for (const label of ["Add to cart", "Follow @morrowpine", "Email jane@example.com", "Call 1-800-555-0199"]) assert.equal(maskText(browser.mask(label)), maskText(label), label);
});

test("a goal picked from stored clicks matches the click as it arrives", () => {
    const goal = match => ({ type: "click", match }), click = target => ({ type: "click", target: { tag: "A", ...target } });
    for (const raw of ["Email sales@acme.example", "Call +44 20 7946 0958"]) {
        assert.ok(clickMatches(goal({ text: maskText(raw) }), click({ text: raw })), raw);
    }
    assert.ok(clickMatches(goal({ href: "/activation/:token" }), click({ href: "/activation/plan2024" })));
    assert.ok(!clickMatches(goal({ text: "Buy now" }), click({ text: "Email sales@acme.example" })));
    assert.ok(!clickMatches(goal({ href: "/pricing" }), click({ href: "/activation/plan2024" })));
});

test("the model keeps addresses and dates it has to look up, and loses other long numbers", () => {
    const given = { page: "https://shop.example/blog/2026-12-17-12345", path: "/blog/2026-12-17-12345", range: "2026-12-01 2026-12-08" };
    assert.deepEqual(maskForModel(given), given);
    for (const card of ["4111 1111 1111 1111", "4111-11-11-1111-1111", "2026-12-17-1234-5678"]) assert.equal(maskForModel(`Card ${card}`), "Card [number]");
});

test("a path of many secrets costs no more for following a keyword", () => {
    const began = performance.now();
    for (let i = 0; i < 100; i++) maskPath("/reset" + "/a1b2".repeat(780));
    assert.ok(performance.now() - began < 400);
    assert.equal(maskPath("/reset/12/a1b2/a1b2"), "/reset/:token/:token/:token");
});
