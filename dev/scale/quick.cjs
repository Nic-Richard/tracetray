// Times chosen dashboard reads on the large site and shows what each one read from the database.
// docker compose -f dev/scale/compose.yml exec server node ../dev/scale/quick.cjs [part of a route,...]
// For a faster loop, build a one-tenth copy with the database's memory capped, under its own project name:
//   SCALE=0.1 MONGO_ARGS="--wiredTigerCacheSizeGB 0.75" docker compose -p tracetray-quick -f dev/scale/compose.yml run --rm server node ../dev/scale/generate.cjs
// Restart the server between runs so nothing is left over from the last one. Times are about a tenth of full size.
require("../demo/isolate.cjs");
const { serverRequire } = require("./visits.cjs");
const world = require("./world.cjs");
const mongoose = serverRequire("mongoose");

const day = ago => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
const wanted = (process.argv[2] || "").split(",");
const site = world.SITES[0];

const ROUTES = [
    "/api/stats", "/api/pages?daily=1", "/api/sessions/timeseries?days=90", "/api/journey", `/api/flow?from=${day(30)}&to=${day(0)}`,
    `/api/flow?from=${day(119)}&to=${day(0)}`, "/api/worth-a-look", "/api/paths?days=90", "/api/export/daily?days=365"
];

(async () => {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    const db = mongoose.connection.db;
    await db.command({ profile: 2 });
    try {
        for (const route of ROUTES.filter(r => wanted.some(w => r.includes(w)))) {
            const url = new URL(route, "http://127.0.0.1:5000");
            url.searchParams.set("site_key", site.key);
            const since = new Date(), from = performance.now();
            const res = await fetch(url);
            await res.arrayBuffer();
            console.log(`\n${((performance.now() - from) / 1000).toFixed(2)}s ${res.status}  ${route}`);
            const ops = await db.collection("system.profile").aggregate([
                { $match: { ts: { $gte: since }, ns: { $not: /system\.profile$/ }, millis: { $gte: 50 } } },
                { $sort: { millis: -1 } }, { $limit: 6 }
            ]).toArray();
            for (const op of ops) console.log(`  ${String(op.millis).padStart(7)}ms  ${op.ns.split(".")[1]} ${op.planSummary || op.op}  read ${(op.docsExamined || 0).toLocaleString("en-CA")} records, ${(op.keysExamined || 0).toLocaleString("en-CA")} index entries`);
        }
    } finally {
        await db.command({ profile: 0 });
        await mongoose.disconnect();
    }
})().catch(err => {
    console.error(err);
    process.exit(1);
});
