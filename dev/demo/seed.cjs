require("./isolate.cjs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { createRequire } = require("node:module");
const { USER_ID, EMAIL, SITE_KEY } = require("./identity.cjs");

const SERVER = path.join(__dirname, "..", "..", "server");
const serverRequire = createRequire(path.join(SERVER, "package.json"));
const mongoose = serverRequire("mongoose");
const { Account } = serverRequire("./src/db/models");
const { getPages } = serverRequire("./src/lib/siteData");
const { runAnalysis } = serverRequire("./src/lib/runAnalysis");

const ORIGIN = "https://morrowpine.example";
const PRODUCT = `${ORIGIN}/products/:product`;
const MIN_ANALYSABLE = 16;

function script(name) {
    const run = spawnSync(process.execPath, ["-r", path.join(__dirname, "isolate.cjs"), path.join("scripts", name), SITE_KEY], { cwd: SERVER, stdio: "inherit" });
    if (run.status !== 0) throw new Error(`${name} failed`);
}

(async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.db.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map(model => model.syncIndexes()));
    const now = new Date();
    await Account.create({
        site_key: SITE_KEY, clerk_user_id: USER_ID, email: EMAIL, plan: "ultra", demo: true, trial_used: true, created_at: now,
        sites: [{
            key: SITE_KEY, name: "Morrowpine Outfitters", url: ORIGIN, domain: "morrowpine.example", created_at: now,
            page_groups: ["/products/:product", "/collections/:collection", "/journal/:post"],
            goals: [
                { id: "demo-cart", name: "Added to cart", type: "click", match: { text: "Add to cart", tag: "BUTTON" }, pages: [PRODUCT], target: 0.3, backfill: "done", created_at: now },
                { id: "demo-shop", name: "Shop hiking packs", type: "click", match: { text: "Shop hiking packs" }, pages: [`${ORIGIN}/`], target: null, backfill: "done", created_at: now },
                { id: "demo-checkout", name: "Started checkout", type: "click", match: { text: "Checkout", tag: "BUTTON" }, pages: [`${ORIGIN}/cart`], target: null, backfill: "done", created_at: now },
                { id: "demo-pay", name: "Paid", type: "click", match: { text: "Pay now", tag: "BUTTON" }, pages: [`${ORIGIN}/checkout`], target: 0.85, backfill: "done", created_at: now },
                { id: "demo-order", name: "Reached the thank-you page", type: "page", match: { page: `${ORIGIN}/checkout/done` }, pages: [PRODUCT], target: null, backfill: "done", created_at: now }
            ],
            main_goals: [{ page: PRODUCT, goal: "demo-cart" }, { page: `${ORIGIN}/`, goal: "demo-shop" }, { page: `${ORIGIN}/cart`, goal: "demo-checkout" }, { page: `${ORIGIN}/checkout`, goal: "demo-pay" }],
            paths: [
                { id: "demo-buying", name: "Buying", steps: [PRODUCT, `${ORIGIN}/cart`, `${ORIGIN}/checkout`, `${ORIGIN}/checkout/done`], created_at: now },
                { id: "demo-research", name: "Read, then buy", steps: [`${ORIGIN}/journal/:post`, PRODUCT, `${ORIGIN}/cart`], created_at: now },
                { id: "demo-browse", name: "Browse from home", steps: [`${ORIGIN}/`, `${ORIGIN}/collections/:collection`, PRODUCT, `${ORIGIN}/cart`], created_at: now }
            ]
        }]
    });
    script("shoot-demo.js");
    script("seed-demo.js");
    for (const page of await getPages(SITE_KEY)) if (page.analysable >= MIN_ANALYSABLE) await runAnalysis(SITE_KEY, page.page);
    await mongoose.disconnect();
    console.log("The Morrowpine demo is ready.");
})().catch(err => {
    console.error(err);
    process.exit(1);
});
