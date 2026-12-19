const express = require("express");
const router = express.Router();
const { getAuth } = require("@clerk/express");
const { requireAuth } = require("../middleware/auth");
const { forgetDays, savedRead } = require("../lib/dayStats");
const { Account, Session, AnalysisResult, PageDay, PageShot } = require("../db/models");
const { getSessionCounts, latestAnalysis, latestVisitData, getTimeseries, getUxTrends, getPages, getPagesDaily, getJourney, getFlow } = require("../lib/siteData");
const { groupSizes } = require("../lib/pageDays");
const { resolveSiteKey } = require("../lib/siteAccount");
const { lockedPages } = require("../lib/limits");
const { viewFor, within, daysShown } = require("../lib/planView");
const { getClickSummary } = require("../lib/clickSummary");
const { refuseDemo } = require("../lib/demo");
const { computeAttentionProfile } = require("../lib/attentionProfile");
const { sectionAttention } = require("../lib/sectionAttention");
const { pageTrace, groupRoutes } = require("../lib/trace");
const { worthALook } = require("../lib/worthALook");
const { refreshShots, shotInfo, shotFile } = require("../lib/pageShots");
const { sourceName } = require("../lib/sources");
const { forgetReads } = require("../lib/keptReads");
const logger = require("../lib/logger");

const PAGE_LIST_DAYS = 30;
const TIMELINE_DAYS = 84;

function deviceShifts(source, stories = {}) {
    if (!source?.shifts || source.structure === "none") return null;
    const { bin_weeks, bins, groups, map, impact } = source.shifts;
    return {
        structure: source.structure, bin_weeks, bins, map: map || null, impact: impact || null,
        method: {
            k: source.k, silhouette: source.silhouette_score ?? null, stability: source.stability ?? null, agreement: source.algorithm_agreement ?? null,
            null_silhouette: source.k_rationale?.null_silhouette ?? null, null_silhouette_max: source.k_rationale?.null_silhouette_max ?? null,
            k_range: source.k_rationale?.k_range_evaluated || [], silhouettes: source.k_rationale?.silhouettes || [],
            goal_informed: source.k_rationale?.goal_informed ?? null, visits: source.k_rationale?.n_sessions ?? null,
            effects: (source.kruskal_wallis || []).filter(r => typeof r.effect_size === "number").map(r => ({ feature: r.feature, effect: r.effect_size, p: r.p_value }))
        },
        groups: (source.clusters || []).filter(c => groups[c.id]).map(c => ({
            id: c.id, key: stories?.[c.id]?.key || null, headline: stories?.[c.id]?.headline || c.label, ...groups[c.id]
        }))
    };
}

router.get("/api/stats", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const page   = req.query.page || "all";
        const view = await viewFor(account, siteKey);
        const counts = await getSessionCounts(siteKey, page, view);
        const lastResult = await latestAnalysis(siteKey, page, view);

        const clickSummary = await getClickSummary(siteKey, page, 15, view);

        res.json({
            total_sessions:          counts.total,
            analysable_sessions:     counts.analysable,
            site_analysable_sessions: counts.siteAnalysable,
            desktop_sessions:        counts.desktop,
            mobile_sessions:         counts.mobile,
            last_analysis:           lastResult || null,
            plan:                    account.plan,
            site_key:                siteKey,
            click_summary:           clickSummary
        });
    } catch (err) {
        logger.error("stats error:", err);
        res.status(500).json({ error: "failed to fetch stats" });
    }
});

router.get("/api/sessions/recent", requireAuth(), async (req, res) => {
    try {
        const account  = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account)  return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const limit    = Math.min(parseInt(req.query.limit) || 20, 100);
        const day = value => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN);
        const start = day(String(req.query.from || "")), end = day(String(req.query.to || ""));
        const range = {
            ...(Number.isFinite(start) ? { $gte: start } : {}),
            ...(Number.isFinite(end) ? { $lt: end + 24 * 60 * 60 * 1000 } : {})
        };
        const device = req.query.device === "desktop" || req.query.device === "mobile" ? { device_type: req.query.device } : {};
        const sessions = await Session.find(
            within({ site_key: siteKey, end_time: { $ne: null }, ...device, ...(Object.keys(range).length ? { start_time: range } : {}) }, await viewFor(account, siteKey)),
            { session_id:1, start_time:1, end_time:1, page:1, summary:1, device_type:1, referrer:1, _id:0 }
        ).sort({ start_time: -1 }).limit(limit).lean();

        res.json(sessions.map(({ referrer, ...rest }) => {
            let origin = "";
            try { origin = new URL(rest.page).origin; } catch { /* page without an origin */ }
            return { ...rest, source: sourceName(referrer, origin) };
        }));
    } catch (err) {
        logger.error("sessions error:", err);
        res.status(500).json({ error: "failed to fetch sessions" });
    }
});

router.get("/api/sessions/timeseries", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const view = await viewFor(account, siteKey);
        const days = daysShown(Math.max(1, Math.min(parseInt(req.query.days) || 14, 90)), view);
        const goal = account.sites?.find(s => s.key === siteKey)?.goals?.find(g => g.id === req.query.goal);
        res.json(await getTimeseries(siteKey, { days, page: req.query.page || null, view, goalId: goal?.id || null }));
    } catch (err) {
        logger.error("timeseries error:", err);
        res.status(500).json({ error: "failed to fetch session trend" });
    }
});

router.get("/api/ux-trends", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const weeks = Math.max(2, Math.min(parseInt(req.query.weeks) || 8, 26));
        const { since } = await viewFor(account, siteKey);
        res.json(await getUxTrends(siteKey, { page: req.query.page || "all", weeks, since }));
    } catch (err) {
        logger.error("ux-trends error:", err);
        res.status(500).json({ error: "failed to fetch UX trends" });
    }
});

router.get("/api/pages", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const view = await viewFor(account, siteKey);
        const daily = req.query.daily === "1";
        const [pages, sizes, locked, dailyOf] = await Promise.all([
            getPages(siteKey, { view, days: PAGE_LIST_DAYS }), groupSizes(siteKey, view.sinceDay), lockedPages(account),
            daily ? getPagesDaily(siteKey, { days: daysShown(TIMELINE_DAYS, view), view }) : null
        ]);
        res.json(pages.map(p => ({
            ...p,
            ...(dailyOf ? { daily: dailyOf(p.page) } : {}),
            ...(sizes[p.page] ? { pages_in_group: sizes[p.page] } : {}),
            ...(locked.has(`${siteKey}|${p.page}`) ? { locked: true } : {})
        })));
    } catch (err) {
        logger.error("pages error:", err);
        res.status(500).json({ error: "failed to fetch pages" });
    }
});

router.post("/api/pages/reset", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });
        if (refuseDemo(account, res)) return;

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const { page } = req.body;
        if (typeof page !== "string" || !page) return res.status(400).json({ error: "page is required" });

        const result = await Session.deleteMany({ site_key: siteKey, page });
        await AnalysisResult.deleteMany({ site_key: siteKey, page });
        await PageDay.deleteMany({ site_key: siteKey, page });
        await forgetDays(siteKey);
        forgetReads(siteKey);

        res.json({ deleted_sessions: result.deletedCount });
    } catch (err) {
        logger.error("page reset error:", err);
        res.status(500).json({ error: "failed to reset page history" });
    }
});

const FLOW_MAX_DAYS = 120;
const dayOf = value => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : null);

router.get("/api/journey", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const from = dayOf(req.query.from), to = dayOf(req.query.to);
        if (req.query.from || req.query.to) {
            if (!from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 86400000 >= FLOW_MAX_DAYS) return res.status(400).json({ error: "choose dates up to four months apart" });
            const device = req.query.device === "desktop" || req.query.device === "mobile" ? req.query.device : null;
            const view = await viewFor(account, siteKey);
            return res.json({ ...await getJourney(siteKey, { from, to, device, view }), from, to });
        }
        res.json(await getJourney(siteKey));
    } catch (err) {
        logger.error("journey error:", err);
        res.status(500).json({ error: "failed to fetch journey data" });
    }
});

router.get("/api/flow", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const from = dayOf(req.query.from), to = dayOf(req.query.to);
        if (!from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 86400000 >= FLOW_MAX_DAYS) return res.status(400).json({ error: "choose dates up to four months apart" });
        const device = req.query.device === "desktop" || req.query.device === "mobile" ? req.query.device : null;
        const view = await viewFor(account, siteKey);
        res.json(await getFlow(siteKey, { from, to, device, view }));
    } catch (err) {
        logger.error("flow error:", err);
        res.status(500).json({ error: "failed to fetch the flow" });
    }
});

router.get("/api/worth-a-look", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const view = await viewFor(account, siteKey);
        const name = JSON.stringify(["worth", view.historyDays, view.hidden]);
        res.json({ findings: await savedRead(siteKey, name, () => worthALook(siteKey, view)) });
    } catch (err) {
        logger.error("worth a look error:", err);
        res.status(500).json({ error: "failed to fetch findings" });
    }
});

router.get("/api/group-shifts", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const page = req.query.page || "all";
        // latestAnalysis rebuilds the group names on read, so the map and the cards always agree.
        const view = await viewFor(account, siteKey);
        const latest = await latestAnalysis(siteKey, page, view);
        // The map replays every day the analysis read, which can be more than the plan shows after a downgrade.
        const tooLong = Boolean(latest && view.historyDays && (latest.scope?.window_days ?? 90) > view.historyDays);
        if (!latest || tooLong) return res.json({ ran_at: null, goal: null, changes: [], desktop: null, mobile: null, ...(tooLong ? { needs_refresh: true } : {}) });
        const site = account.sites?.find(s => s.key === siteKey);
        const changes = (site?.page_changes || []).filter(c => c.page === page).map(c => ({ day: c.day, note: c.note || null }));
        res.json({
            ran_at: latest.ran_at,
            goal: latest.goal?.name || null,
            changes,
            desktop: deviceShifts(latest, latest.interpretation?.cluster_stories),
            mobile: deviceShifts(latest.mobile, latest.interpretation?.mobile_cluster_stories)
        });
    } catch (err) {
        logger.error("group shifts error:", err);
        res.status(500).json({ error: "failed to fetch group shifts" });
    }
});

router.get("/api/attention-profile", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });

        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const page   = req.query.page || null;
        const view = await viewFor(account, siteKey);
        const result = await computeAttentionProfile(siteKey, page, view);
        if (page) refreshShots(siteKey, page).catch(err => logger.error("page shot refresh failed:", err));

        res.json({ ...result, shots: page ? await shotInfo(siteKey, page) : {}, sections: await sectionAttention(siteKey, page, view) });
    } catch (err) {
        logger.error("attention profile error:", err);
        res.status(500).json({ error: "failed to generate attention profile" });
    }
});

router.get("/api/trace", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });
        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const { page } = req.query;
        if (typeof page !== "string" || !page) return res.status(400).json({ error: "page is required" });
        const site = account.sites?.find(s => s.key === siteKey);
        if (!site) return res.status(403).json({ error: "website not available" });

        const device = req.query.device === "mobile" ? "mobile" : "desktop";
        const group = /^\d$/.test(req.query.group) ? Number(req.query.group) : null;
        res.json({ trace: await pageTrace(site, page, device, { view: await viewFor(account, siteKey), group }) });
    } catch (err) {
        logger.error("trace error:", err);
        res.status(500).json({ error: "failed to trace this page" });
    }
});

router.get("/api/group-routes", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });
        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });
        const { page } = req.query;
        if (typeof page !== "string" || !page) return res.status(400).json({ error: "page is required" });
        const site = account.sites?.find(s => s.key === siteKey);
        if (!site) return res.status(403).json({ error: "website not available" });
        const device = req.query.device === "mobile" ? "mobile" : "desktop";
        res.json({ routes: await groupRoutes(site, page, device, { view: await viewFor(account, siteKey) }) });
    } catch (err) {
        logger.error("group routes error:", err);
        res.status(500).json({ error: "failed to read group routes" });
    }
});

router.get("/api/visitor-field", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });
        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const page = typeof req.query.page === "string" && req.query.page ? req.query.page : "all";
        const device = req.query.device === "mobile" ? "mobile" : "desktop";
        const view = await viewFor(account, siteKey);
        const latest = await latestVisitData(siteKey, page, view);
        const none = { ran_at: null, goal: null, device, field: null, sections: [], changes: [] };
        // The dots cover every day the analysis read, which can be more than the plan shows after a downgrade.
        if (latest && view.historyDays && (latest.scope?.window_days ?? 90) > view.historyDays) return res.json({ ...none, needs_refresh: true });
        const field = latest?.visitor_field?.[device];
        if (!field) return res.json(none);
        const shot = page !== "all" ? await PageShot.findOne({ site_key: siteKey, page, device, error: null, layout: { $exists: true } }, { layout: 1, page_height: 1 }).lean() : null;
        const sections = shot?.page_height > 0 ? (shot.layout?.sections || []).map(s => ({ name: s.name, from: Math.round(s.top / shot.page_height * 1000) / 1000 })) : [];
        const site = account.sites?.find(s => s.key === siteKey);
        const changes = (site?.page_changes || []).filter(c => c.page === page && (!view.sinceDay || c.day >= view.sinceDay)).map(c => ({ day: c.day, note: c.note || null }));
        res.json({ ran_at: latest.ran_at, goal: latest.goal?.name || null, device, field, sections, changes });
    } catch (err) {
        logger.error("visitor field error:", err);
        res.status(500).json({ error: "failed to fetch the visitor field" });
    }
});

router.get("/api/page-shot", requireAuth(), async (req, res) => {
    try {
        const account = await Account.findOne({ clerk_user_id: getAuth(req).userId }).lean();
        if (!account) return res.status(404).json({ error: "account not found" });
        const siteKey = resolveSiteKey(req, account);
        if (!siteKey) return res.status(403).json({ error: "website not available" });

        const device = req.query.device === "mobile" ? "mobile" : "desktop";
        const file = req.query.page ? await shotFile(siteKey, String(req.query.page), device) : null;
        if (!file) return res.status(404).json({ error: "no picture of this page yet" });
        res.set("Cache-Control", "private, max-age=3600");
        res.sendFile(file);
    } catch (err) {
        logger.error("page shot error:", err);
        res.status(500).json({ error: "failed to load the page picture" });
    }
});

module.exports = router;
