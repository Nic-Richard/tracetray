// Runs each site's busiest pages through the analysis, so the groups are there when the dashboard opens.
// docker compose -f dev/scale/compose.yml exec server node ../dev/scale/analyse.cjs
require("../demo/isolate.cjs");
const { serverRequire } = require("./visits.cjs");
const world = require("./world.cjs");

const PAGES_PER_SITE = 8;
const MIN_ANALYSABLE = 16;

async function analyseSites() {
    const { runAnalysis } = serverRequire("./src/lib/runAnalysis");
    const { getPages } = serverRequire("./src/lib/siteData");
    for (const site of world.SITES) {
        const pages = (await getPages(site.key)).filter(p => p.analysable >= MIN_ANALYSABLE).slice(0, PAGES_PER_SITE);
        for (const page of pages) {
            const from = Date.now();
            try {
                const result = await runAnalysis(site.key, page.page);
                console.log(`  ${page.page}: groups ${result.k}/${result.mobile?.k ?? 0}, ${((Date.now() - from) / 1000).toFixed(1)}s`);
            } catch (err) {
                console.log(`  ${page.page} failed: ${err.message}`);
            }
        }
    }
}

module.exports = analyseSites;

if (require.main === module) {
    const mongoose = serverRequire("mongoose");
    mongoose.connect(process.env.MONGODB_URI, { autoIndex: false }).then(analyseSites).then(() => mongoose.disconnect()).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
