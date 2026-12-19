// Runs a site's regroup after its page groups change. regrouping_at stays on the site until the run finishes,
// so one cut short by a restart or an error is picked up again.
const { Account } = require("../db/models");
const { regroupSite } = require("./pageDays");
const logger = require("./logger");

const running = new Set();
const isRegrouping = siteKey => running.has(siteKey);

async function startRegroup(siteKey, rules) {
    running.add(siteKey);
    try {
        await regroupSite(siteKey, rules);
        await Account.updateOne({ "sites.key": siteKey }, { $unset: { "sites.$.regrouping_at": "" } });
    } catch (err) {
        logger.error(`regroup error  key=${siteKey}:`, err);
    } finally {
        running.delete(siteKey);
    }
}

async function resumeRegroups() {
    const accounts = await Account.find({ deletion_requested_at: null, "sites.regrouping_at": { $ne: null } }, { sites: 1 }).lean();
    for (const account of accounts) {
        for (const site of account.sites || []) {
            if (site.regrouping_at && !running.has(site.key)) await startRegroup(site.key, site.page_groups || []);
        }
    }
}

module.exports = { isRegrouping, startRegroup, resumeRegroups };
