// Every tracker batch needs its site's account; a short cache saves a lookup per request, including for
// unknown keys. Plan and goal changes reach tracking within ACCOUNT_CACHE_MS.
const { Account } = require("../db/models");
const { ensureAccountSites } = require("./siteAccount");

const ACCOUNT_CACHE_MS = 30 * 1000;
const cache = new Map();

async function accountFor(siteKey) {
    const hit = cache.get(siteKey);
    if (hit && Date.now() - hit.at < ACCOUNT_CACHE_MS) return hit.account;
    const account = await Account.findOne({ deletion_requested_at: null, $or: [{ site_key: siteKey }, { "sites.key": siteKey }] });
    if (account) await ensureAccountSites(account);
    if (cache.size > 10000) cache.clear();
    cache.set(siteKey, { at: Date.now(), account });
    return account;
}

const forgetSite = siteKey => cache.delete(siteKey);

module.exports = { accountFor, forgetSite };
