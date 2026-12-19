// Builds the large local dataset. SCALE multiplies every traffic figure (1 is about 10 million page views).
// docker compose -f dev/scale/compose.yml run --rm server node ../dev/scale/generate.cjs
const os = require("node:os");
const path = require("node:path");
const { Worker, isMainThread, workerData, parentPort } = require("node:worker_threads");
const { spawnSync } = require("node:child_process");

const SCALE = Number(process.env.SCALE) > 0 ? Number(process.env.SCALE) : 1;
const uri = process.env.MONGODB_URI;

const BATCH = 2000;
const JOURNEYS_PER_JOB = 4000;
// The quiet sites are the small-site screens, so they keep their size at any scale.
const visitsOf = site => site.visits * (site.kind === "quiet" ? 1 : SCALE);

async function work() {
    const { journey, serverRequire } = require("./visits.cjs");
    const shop = require("../../server/scripts/demo-visits");
    const mongoose = serverRequire("mongoose");
    await mongoose.connect(workerData.uri);
    const sessions = mongoose.connection.db.collection("sessions");
    const sites = workerData.sites.map(s => ({ ...s, share: new Map(s.share) }));
    parentPort.on("message", async job => {
        if (!job) { await mongoose.disconnect(); parentPort.close(); return; }
        const site = sites[job.site];
        shop.reseed(job.seed);
        for (let i = 0; i < 20; i++) shop.rand();
        const monthly = new Map();
        const rates = page => {
            if (!monthly.has(page)) monthly.set(page, require("./visits.cjs").serverRequire("./src/lib/sampling").rateFor((site.share.get(page) || 0) * site.monthly, site.accountMonthly));
            return monthly.get(page);
        };
        let docs = [], written = 0;
        for (let n = 0; n < job.journeys; n++) {
            docs.push(...journey({ site, layouts: site.layouts, rates, goals: site.goals, groups: site.groups, now: workerData.now, day: job.day, id: `${job.site}.${job.day}.${job.chunk}.${n}` }));
            if (docs.length >= BATCH) { await sessions.insertMany(docs, { ordered: false }); written += docs.length; docs = []; }
        }
        if (docs.length) { await sessions.insertMany(docs, { ordered: false }); written += docs.length; }
        parentPort.postMessage(written);
    });
    parentPort.postMessage(0);
}

// The share of a day's visits that arrive before this time of day, so today isn't a whole day squeezed into a morning.
function soFar(now) {
    const hours = (now % 86400000) / 3600000;
    const chances = Array.from({ length: 24 }, (_, hour) => Math.exp(-(((hour - 14) / 4.5) ** 2) / 2));
    return chances.reduce((sum, c, hour) => sum + c * Math.max(0, Math.min(1, hours - hour)), 0) / chances.reduce((a, b) => a + b, 0);
}

async function main() {
    require("../demo/isolate.cjs");
    const { USER_ID, EMAIL } = require("../demo/identity.cjs");
    const world = require("./world.cjs");
    const { survey, serverRequire } = require("./visits.cjs");
    const mongoose = serverRequire("mongoose");
    const { Account, PageShot, Session } = serverRequire("./src/db/models");
    const { rebuildSite } = serverRequire("./src/lib/pageDays");
    const SERVER = path.join(__dirname, "..", "..", "server");
    const times = [];
    const timed = async (label, fn) => {
        const from = Date.now();
        const value = await fn();
        times.push([label, Date.now() - from]);
        console.log(`${label}: ${((Date.now() - from) / 1000).toFixed(1)}s`);
        return value;
    };

    mongoose.set("autoIndex", false);
    await mongoose.connect(uri);
    const db = mongoose.connection.db;
    await db.dropDatabase();
    const now = Date.now(), created = new Date(now - world.HISTORY_DAYS * 86400000);

    const siteDocs = world.SITES.map(s => ({
        key: s.key, name: s.name, url: `https://${s.host}`, domain: s.host, created_at: created,
        ...(s.kind === "shop" ? world.flagshipSettings(`https://${s.host}`) : s.kind === "blog" ? world.blogSettings(`https://${s.host}`) : { page_groups: world.GROUPS })
    }));
    await Account.create({ site_key: world.SITES[0].key, clerk_user_id: USER_ID, email: EMAIL, plan: "enterprise", demo: true, trial_used: true, created_at: created, sites: siteDocs });
    const shot = spawnSync(process.execPath, ["-r", path.join(__dirname, "..", "demo", "isolate.cjs"), "scripts/shoot-demo.js", world.SITES[0].key], { cwd: SERVER, stdio: "inherit" });
    if (shot.status !== 0) throw new Error("page pictures failed");

    const shots = await PageShot.find({ site_key: world.SITES[0].key, layout: { $exists: true } }).lean();
    const first = `https://${world.SITES[0].host}`;
    const layouts = Object.fromEntries(shots.map(s => [`${s.page.replace(first, "")}|${s.device}`, { ...s.layout, height: s.page_height }]));
    for (const s of world.SITES.slice(1).filter(s => s.shots)) {
        await PageShot.collection.insertMany(shots.map(({ _id, ...row }) => ({ ...row, site_key: s.key, page: row.page.replace(first, `https://${s.host}`), address: row.address.replace(first, `https://${s.host}`) })));
    }

    const others = Array.from({ length: Math.ceil(world.OTHERS.accounts * Math.min(1, SCALE * 10)) }, (_, i) => ({
        key: `tt_other_${i}`, name: `Customer ${i}`, host: `customer${i}.example`, visits: world.OTHERS.visits, days: world.OTHERS.days, kind: "shop", phone: 0.5
    }));
    await Account.insertMany(others.map((s, i) => ({ site_key: s.key, clerk_user_id: `other_${i}`, email: `customer${i}@example.com`, plan: ["free", "starter", "pro"][i % 3], created_at: created,
        sites: [{ key: s.key, name: s.name, url: `https://${s.host}`, domain: s.host, created_at: created, page_groups: world.GROUPS }] })));

    const sites = [], jobs = [];
    const all = [...world.SITES, ...others];
    const flagship = survey(world.SITES[0], layouts, world.GROUPS);
    for (const [index, spec] of all.entries()) {
        const own = index < world.SITES.length;
        const groups = world.GROUPS;
        const sample = index === 0 ? flagship : own && spec.visits ? survey(spec, layouts, groups, 400) : { perJourney: flagship.perJourney, share: new Map() };
        sites.push({ ...spec, groups, goals: (own && siteDocs[index].goals) || [], layouts: spec.kind === "shop" ? layouts : {}, share: [...sample.share], monthly: visitsOf(spec) / spec.days * 30 });
        const journeys = visitsOf(spec) / sample.perJourney;
        const weights = Array.from({ length: spec.days }, (_, day) => world.dayWeight(day, spec.days, new Date(now - day * 86400000).getUTCDay()));
        const total = weights.reduce((a, b) => a + b, 0);
        let owed = 0;
        for (let day = spec.days - 1; day >= 0; day--) {
            owed += journeys * weights[day] / total * (day ? 1 : soFar(now));
            let count = Math.floor(owed);
            owed -= count;
            for (let chunk = 0; count > 0; chunk++) {
                const size = Math.min(count, JOURNEYS_PER_JOB);
                jobs.push({ site: index, day, chunk, journeys: size, seed: 1 + ((index * 7919 + day * 104729 + chunk * 1299709) * 48271) % 2147483646 });
                count -= size;
            }
        }
    }
    const accountMonthly = world.SITES.reduce((sum, s) => sum + visitsOf(s) / s.days * 30, 0);
    for (const [i, site] of sites.entries()) site.accountMonthly = i < world.SITES.length ? accountMonthly : site.monthly;

    const expected = all.reduce((sum, s) => sum + visitsOf(s), 0);
    console.log(`about ${Math.round(expected).toLocaleString("en-CA")} page views across ${all.length} sites`);
    await timed("write visits", () => new Promise((resolve, reject) => {
        const count = Math.max(1, os.cpus().length - 4);
        let written = 0, next = 0, running = count, reported = 0;
        for (let i = 0; i < count; i++) {
            const worker = new Worker(__filename, { workerData: { uri, now, sites } });
            worker.on("error", reject);
            worker.on("exit", code => { if (code) reject(new Error(`a worker stopped with code ${code}`)); else if (!--running) resolve(); });
            worker.on("message", n => {
                written += n;
                if (written - reported >= 500000) { reported = written; console.log(`  ${written.toLocaleString("en-CA")} written`); }
                worker.postMessage(jobs[next++] || null);
            });
        }
    }));
    await timed("build indexes", () => Promise.all(Object.values(mongoose.models).map(model => model.syncIndexes())));
    for (const s of world.SITES) await timed(`daily counts, ${s.name}`, () => rebuildSite(s.key, world.GROUPS));
    await timed("daily counts, other customers", async () => { for (const s of others) await rebuildSite(s.key, world.GROUPS); });
    await timed("analyses", require("./analyse.cjs"));
    const visits = await Session.estimatedDocumentCount();
    await db.collection("scale_meta").insertOne({ built_at: new Date(now), scale: SCALE, visits, times });
    console.log(`done: ${visits.toLocaleString("en-CA")} visits`);
    await mongoose.disconnect();
}

if (isMainThread) main().catch(err => { console.error(err); process.exit(1); });
else work().catch(err => { throw err; });
