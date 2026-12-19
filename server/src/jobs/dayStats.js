const { Account } = require("../db/models");
const { readyDays } = require("../lib/dayStats");
const { readyJourneys } = require("../lib/siteData");
const { pathFunnels } = require("../lib/paths");
const logger = require("../lib/logger");

// Adds up finished days ahead of time, so opening a screen only has today left to count.
async function settleSites() {
    for await (const account of Account.find({}, { _id: 0, site_key: 1, "sites.key": 1, "sites.paths": 1 }).lean().cursor()) {
        const sites = account.sites?.length ? account.sites : [{ key: account.site_key }];
        for (const site of sites.filter(s => s.key)) {
            // One site failing shouldn't stop the rest.
            try {
                await readyDays(site.key, { settle: true });
                await readyJourneys(site.key, { settle: true });
                if (site.paths?.length) await pathFunnels(site.key, site.paths.map(path => path.steps), { days: 90, settle: true });
            } catch (err) {
                logger.error(`day totals error for ${site.key}:`, err);
            }
        }
    }
}

function startDayStatsJob() {
    let busy = false;
    const run = async () => {
        if (busy) return;
        busy = true;
        try {
            await settleSites();
        } catch (err) {
            logger.error("day totals error:", err);
        } finally {
            busy = false;
        }
    };
    setTimeout(run, 2 * 60 * 1000).unref();
    setInterval(run, 60 * 60 * 1000).unref();
}

module.exports = { startDayStatsJob, settleSites };
