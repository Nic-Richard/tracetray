const { getAuth } = require("@clerk/express");
const { Account } = require("../db/models");
const { resolveSiteKey } = require("../lib/siteAccount");
const { isPageLocked } = require("../lib/limits");
const logger = require("../lib/logger");

const MAX_PAGE = 2000;
const OPEN_WHEN_LOCKED = new Set(["/api/pages/reset"]);

// page and site_key reach queries, so only strings are accepted.
function createPageAccess({
    userId = req => getAuth(req).userId,
    accountOf = id => Account.findOne({ clerk_user_id: id }).lean(),
    siteOf = resolveSiteKey,
    locked = isPageLocked
} = {}) {
    return async (req, res, next) => {
        const path = req.path.toLowerCase().replace(/\/+$/, "");
        if (!path.startsWith("/api/")) return next();
        const query = req.query || {}, body = req.body && typeof req.body === "object" ? req.body : {};
        if (Object.values(query).some(value => typeof value !== "string")) return res.status(400).json({ error: "each setting can only be given once" });
        for (const value of [query.page, body.page]) {
            if (value != null && (typeof value !== "string" || value.length > MAX_PAGE)) return res.status(400).json({ error: "that isn't a page" });
        }
        if (body.site_key != null && typeof body.site_key !== "string") return res.status(400).json({ error: "that isn't a website" });

        const pages = [query.page, body.page].filter(page => page && page !== "all");
        if (!pages.length || OPEN_WHEN_LOCKED.has(path)) return next();
        try {
            const id = userId(req);
            const account = id ? await accountOf(id) : null;
            const siteKey = account && siteOf(req, account);
            if (!siteKey) return next();
            for (const page of pages) {
                if (await locked(account, siteKey, page)) return res.status(403).json({ error: "this page is past your plan's page limit for this month", limit_reached: "pages" });
            }
        } catch (err) {
            logger.error("page access error:", err);
            return res.status(500).json({ error: "couldn't check that page" });
        }
        next();
    };
}

module.exports = { createPageAccess };
