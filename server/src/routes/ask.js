const express = require("express");
const router = express.Router();
const { getAuth } = require("@clerk/express");
const { requireAuth } = require("../middleware/auth");
const { Account } = require("../db/models");
const { getPages } = require("../lib/siteData");
const { resolveSiteKey, getAccountSites } = require("../lib/siteAccount");
const { askAnalytics, ASK_MODEL } = require("../lib/askAnalytics");
const { rateLimit } = require("../lib/rateLimit");
const { recordAskQuestion, askCount, monthOf } = require("../lib/usage");
const { askLimitReached, limitsFor } = require("../lib/limits");
const { viewFor } = require("../lib/planView");
const logger = require("../lib/logger");

const DAY_MS = 24 * 60 * 60 * 1000;

// A guard against scripted use; plan allowances are the real limit.
const userLimit = rateLimit({
    limit: 100,
    windowMs: DAY_MS,
    key: (req) => getAuth(req).userId,
    message: "you've asked 100 questions today, try again tomorrow",
});

router.post("/api/ask", requireAuth(), userLimit, async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });
        if (account.plan === "none") {
            return res.status(403).json({ error: "active subscription required" });
        }

        if (askLimitReached(account, askCount(account, monthOf()))) {
            const limit = limitsFor(account).askQuestions;
            return res.status(403).json({ error: `you've used all ${limit} Ask questions for this month; they start again on the 1st, or upgrade for more`, limit_reached: "ask" });
        }

        const question = String(req.body.question || "").trim();
        if (question.length < 3) return res.status(400).json({ error: "type a question first" });
        if (question.length > 500) return res.status(400).json({ error: "keep the question under 500 characters" });

        const site = getAccountSites(account).find(item => item.key === siteKey);
        let siteHost = site?.domain || null;
        if (!siteHost && site?.url) {
            try { siteHost = new URL(site.url).hostname.replace(/^www\./, ""); } catch {}
        }
        // Only a page this website really has can steer the answer.
        const asked = typeof req.body.page === "string" ? req.body.page.slice(0, 300) : "";
        const page = asked && (await getPages(siteKey)).some(p => p.page === asked) ? asked : null;
        const { answer, toolsUsed, evidence, usage } = await askAnalytics({
            siteKey,
            page,
            siteName: site?.name || site?.url,
            siteHost,
            view: await viewFor(account, siteKey),
            question,
            history: req.body.history
        });

        await recordAskQuestion(account._id);
        logger.info(`ask ${siteKey}: ${toolsUsed.length} lookups, ${usage.input_tokens} in / ${usage.cache_read_input_tokens} cached / ${usage.output_tokens} out on ${ASK_MODEL}`);
        res.json({ answer, lookups: [...new Set(toolsUsed)], evidence });
    } catch (err) {
        if (err.code === "AI_UNAVAILABLE") return res.status(503).json({ error: "questions aren't available right now" });
        logger.error("ask error:", err);
        res.status(502).json({ error: "couldn't answer that just now, try again in a minute" });
    }
});

module.exports = router;
