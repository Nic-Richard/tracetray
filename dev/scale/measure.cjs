// Times every dashboard read, the analyses, the background job queries and the collector against the large dataset.
// docker compose -f dev/scale/compose.yml exec server node ../dev/scale/measure.cjs [pages,analysis,jobs,collect]
require("../demo/isolate.cjs");
const fs = require("node:fs");
const { SITE_KEY, USER_ID } = require("../demo/identity.cjs");
const { serverRequire } = require("./visits.cjs");
const world = require("./world.cjs");
const mongoose = serverRequire("mongoose");
const { Account } = serverRequire("./src/db/models");

const BASE = "http://127.0.0.1:5000";
const DAY_MS = 86400000;
const day = ago => new Date(Date.now() - ago * DAY_MS).toISOString().slice(0, 10);
const only = process.argv[2];
const wanted = part => !only || only.split(",").includes(part);
const seconds = ms => `${(ms / 1000).toFixed(2)}s`;

async function get(route, params) {
    const url = `${BASE}${route}?${new URLSearchParams(params)}`;
    const from = performance.now();
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
        const body = await res.arrayBuffer();
        return { ms: performance.now() - from, status: res.status, kb: Math.round(body.byteLength / 1024), body };
    } catch (err) {
        return { ms: performance.now() - from, status: err.name, kb: 0 };
    }
}

function reads(site, page) {
    const range = { from: day(30), to: day(0) };
    const whole = [
        ["/api/stats"], ["/api/pages", { daily: "1" }], ["/api/sessions/recent", { limit: "100" }], ["/api/sessions/timeseries", { days: "90" }],
        ["/api/ux-trends", { weeks: "12" }], ["/api/journey"], ["/api/flow", range], ["/api/flow", { from: day(119), to: day(0) }], ["/api/worth-a-look"],
        ["/api/goals"], ["/api/wins"], ["/api/usage"], ["/api/page-groups"], ["/api/paths", { days: "90" }], ["/api/export/daily", { days: "365" }], ["/api/export/groups"]
    ];
    if (!page) return whole.map(([route, params]) => [route, { site_key: site, ...params }]);
    return [
        ["/api/stats"], ["/api/sessions/timeseries", { days: "90" }], ["/api/ux-trends", { weeks: "12" }], ["/api/group-shifts"], ["/api/attention-profile"],
        ["/api/trace", { device: "desktop" }], ["/api/trace", { device: "mobile" }], ["/api/group-routes"], ["/api/visitor-field"], ["/api/clicks"], ["/api/forms"],
        ["/api/page-sections"], ["/api/goal-rates", { days: "90" }], ["/api/goal-trend"], ["/api/page-changes"], ["/api/compare", { day: day(world.STORY.sizeGuide) }],
        ["/api/pages/members", { days: "90" }], ["/api/pages/members", { q: "ridge" }]
    ].map(([route, params]) => [route, { site_key: site, page, ...params }]);
}

async function timeReads() {
    const flagship = world.SITES[0];
    const origin = `https://${flagship.host}`;
    const targets = [
        ...world.SITES.map(s => [s.name, s.key, null]),
        ...["/products/:product", "/", "/checkout", "/journal/:post"].map(p => [`${flagship.name} ${p}`, flagship.key, origin + p])
    ];
    console.log("\nDashboard reads (first load, then again)");
    for (const [name, key, page] of targets) {
        console.log(`\n${name}`);
        for (const [route, params] of reads(key, page)) {
            const first = await get(route, params), again = await get(route, params);
            const { site_key, page: _, ...shown } = params;
            console.log(`  ${seconds(first.ms).padStart(8)} ${seconds(again.ms).padStart(8)} ${String(first.status).padEnd(4)} ${String(first.kb).padStart(6)}kB  ${route} ${new URLSearchParams(shown)}`);
        }
    }
}

// Peak memory of the Python steps, read while they run.
function watchPython() {
    let peak = 0;
    const timer = setInterval(() => {
        for (const pid of fs.readdirSync("/proc").filter(n => /^\d+$/.test(n))) {
            try {
                const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
                if (/^Name:\s+python/m.test(status)) peak = Math.max(peak, Number(status.match(/VmHWM:\s+(\d+)/)?.[1]) || 0);
            } catch { /* the process ended */ }
        }
    }, 100);
    return () => { clearInterval(timer); return Math.round(peak / 1024); };
}

async function timeAnalyses() {
    const { runAnalysis } = serverRequire("./src/lib/runAnalysis");
    const { getPages } = serverRequire("./src/lib/siteData");
    console.log("\nAnalyses");
    for (const site of world.SITES) {
        const pages = (await getPages(site.key)).filter(p => p.analysable >= 16).slice(0, site.key === SITE_KEY ? 12 : 3);
        for (const page of pages) {
            const from = performance.now(), stop = watchPython();
            try {
                const result = await runAnalysis(site.key, page.page);
                console.log(`  ${seconds(performance.now() - from).padStart(8)} python ${stop()}MB  ${page.page}  visits ${page.analysable} read ${result.session_count} groups ${result.k}/${result.mobile?.k ?? 0}`);
            } catch (err) {
                stop();
                console.log(`  ${seconds(performance.now() - from).padStart(8)} failed  ${page.page}: ${err.message}`);
            }
        }
    }
}

async function timeJobs() {
    const db = mongoose.connection.db, sessions = db.collection("sessions");
    const cutoff = Date.now() - 30 * 60 * 1000;
    const queries = [
        ["abandoned visits, every 2 minutes", { end_time: null, $or: [{ updated_at: { $lt: cutoff } }, { updated_at: { $exists: false }, start_time: { $lt: cutoff } }] }],
        ["raw events to trim, every 6 hours", { start_time: { $lt: Date.now() - 90 * DAY_MS }, "events.0": { $exists: true } }],
        ["old visits to delete, every 6 hours", { start_time: { $lt: Date.now() - 400 * DAY_MS } }]
    ];
    console.log("\nBackground job queries");
    for (const [name, filter] of queries) {
        const stats = (await sessions.find(filter).explain("executionStats")).executionStats;
        console.log(`  ${seconds(stats.executionTimeMillis).padStart(8)}  ${name}: examined ${stats.totalDocsExamined.toLocaleString("en-CA")} visits, returned ${stats.nReturned.toLocaleString("en-CA")}`);
    }
    const { getWeeklySummary } = serverRequire("./src/lib/weeklySummary");
    const account = await Account.findOne({ clerk_user_id: USER_ID }).lean();
    const from = performance.now();
    await getWeeklySummary(account);
    console.log(`  ${seconds(performance.now() - from).padStart(8)}  this account's weekly email`);
}

// Visits arriving at once, each sending a few batches the way the tracker does.
async function timeCollect() {
    const account = await Account.findOne({ clerk_user_id: USER_ID }).lean();
    const site = account.sites.find(s => s.key === SITE_KEY);
    console.log("\nCollector");
    for (const concurrency of [10, 50, 200]) {
        const times = [], failures = new Map();
        const until = Date.now() + 20000;
        let visit = 0;
        const send = async () => {
            while (Date.now() < until) {
                const n = visit++, id = `load-${concurrency}-${Date.now()}-${n}`, start = Date.now() - 20000;
                for (let batch = 1; batch <= 3; batch++) {
                    const events = Array.from({ length: 60 }, (_, i) => ({ type: i % 30 === 7 ? "click" : "mousemove", tag: "BUTTON", text: "Add to cart", x: 200 + i, y: 300, delta_t: 80, timestamp: start + batch * 5000 + i * 80 }));
                    const from = performance.now();
                    const res = await fetch(`${BASE}/collect`, {
                        method: "POST",
                        // No Origin header: the demo guard only takes its own, and the collector falls back to the page address.
                        headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130", "x-forwarded-for": `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` },
                        body: JSON.stringify({ key: SITE_KEY, session_id: id, batch, page: `${site.url}/products/ridge-pack-${n % 500}`, device_type: "desktop", start_time: start, sent_at: Date.now(), events,
                            ...(batch === 3 ? { end_time: Date.now(), visible_ms: 20000, summary: { duration_ms: 20000, total_events: 180, clicks: 6, mouse_moves: 174 } } : {}) })
                    });
                    times.push(performance.now() - from);
                    if (res.status !== 200) failures.set(res.status, (failures.get(res.status) || 0) + 1);
                }
            }
        };
        const dashboard = (async () => { await new Promise(r => setTimeout(r, 5000)); return get("/api/stats", { site_key: SITE_KEY }); })();
        await Promise.all(Array.from({ length: concurrency }, send));
        times.sort((a, b) => a - b);
        const at = share => Math.round(times[Math.floor((times.length - 1) * share)]);
        console.log(`  ${concurrency} at once: ${Math.round(times.length / 20)} batches/s, half under ${at(0.5)}ms, 99% under ${at(0.99)}ms, refused ${JSON.stringify([...failures])}, stats meanwhile ${seconds((await dashboard).ms)}`);
    }
    // Left in place they would be the newest visits on the product pages.
    await mongoose.connection.db.collection("sessions").deleteMany({ site_key: SITE_KEY, session_id: /^load-/ });
    await mongoose.connection.db.collection("page_days").deleteMany({ site_key: SITE_KEY, path: /\/products\/ridge-pack-\d+$/ });
}

async function slowQueries() {
    const rows = await mongoose.connection.db.collection("system.profile").aggregate([
        { $match: { millis: { $gte: 100 } } },
        { $group: { _id: { ns: "$ns", op: "$op", plan: "$planSummary" }, times: { $sum: 1 }, worst: { $max: "$millis" }, examined: { $max: "$docsExamined" } } },
        { $sort: { worst: -1 } }, { $limit: 30 }
    ]).toArray();
    console.log("\nDatabase operations over 100ms (worst first)");
    for (const r of rows) console.log(`  ${String(r.worst).padStart(7)}ms x${String(r.times).padEnd(4)} ${r._id.ns.split(".")[1]} ${r._id.op} ${r._id.plan || ""} examined up to ${(r.examined || 0).toLocaleString("en-CA")}`);
}

(async () => {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    const db = mongoose.connection.db;
    const meta = await db.collection("scale_meta").findOne({});
    if (!meta) throw new Error("build the dataset first: npm run scale:build");
    console.log(`${meta.visits.toLocaleString("en-CA")} visits, scale ${meta.scale}`);
    await db.command({ profile: 0 });
    await db.collection("system.profile").drop().catch(() => {});
    await db.createCollection("system.profile", { capped: true, size: 64 * 1024 * 1024 });
    await db.command({ profile: 1, slowms: 100 });
    // Analyses come first so the screens that read them have something to read.
    if (wanted("analysis")) await timeAnalyses();
    if (wanted("pages")) await timeReads();
    if (wanted("jobs")) await timeJobs();
    if (wanted("collect")) await timeCollect();
    await slowQueries();
    await db.command({ profile: 0 });
    await mongoose.disconnect();
})().catch(err => {
    console.error(err);
    process.exit(1);
});
