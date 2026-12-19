const express = require("express");
const router = express.Router();
const { getAuth } = require("@clerk/express");
const { requireAuth } = require("../middleware/auth");
const { Account, PageDay, PageShot, Session } = require("../db/models");
const { keptRead } = require("../lib/keptReads");
const { storedTarget } = require("../lib/privacy");
const { resolveSiteKey } = require("../lib/siteAccount");
const { limitsFor, hasFeature } = require("../lib/limits");
const { parseGoal, matchChanged, appliesTo, isGoalPage } = require("../lib/goals");
const { queueBackfill, removeGoalMarks, goalRate, goalWeeks, mainGoalFor, milestoneCrossed, nextMilestone } = require("../lib/goalHits");
const { viewFor, within, daysShown } = require("../lib/planView");
const logger = require("../lib/logger");

const DAY_MS = 24 * 60 * 60 * 1000;

async function loadSite(req, res) {
    const account = await Account.findOne({ clerk_user_id: getAuth(req).userId });
    if (!account) { res.status(404).json({ error: "account not found" }); return null; }
    const siteKey = resolveSiteKey(req, account);
    const site = siteKey && account.sites.find(item => item.key === siteKey);
    if (!site) { res.status(403).json({ error: "website not available" }); return null; }
    return { account, site };
}

// Plans cap goals per website.
const goalCap = account => limitsFor(account)?.goals ?? 0;

// A section counts as reached once a third of it has scrolled into view, the same rule the attention view uses.
async function sectionDepths(siteKey, page, name) {
    const shots = await PageShot.find({ site_key: siteKey, page, "layout.sections.0": { $exists: true } }, { device: 1, layout: 1, page_height: 1 }).lean();
    const depths = {};
    for (const shot of shots) {
        const section = shot.layout.sections.find(s => s.name === name);
        if (section && shot.page_height > 0) depths[shot.device] = Math.min(1, (section.top + (section.bottom - section.top) / 3) / shot.page_height);
    }
    return depths;
}

// A section goal belongs to the one page its section was picked from.
async function withSectionDepths(siteKey, body) {
    if (body?.match?.kind !== "section") return body;
    const page = Array.isArray(body.pages) && body.pages.length === 1 ? body.pages[0] : null;
    return { ...body, match: { ...body.match, depths: page ? await sectionDepths(siteKey, page, body.match.section) : {} } };
}

const view = goal => ({ id: goal.id, name: goal.name, type: goal.type, match: goal.match, pages: goal.pages || [], target: goal.target ?? null, backfill: goal.backfill || "done" });

router.get("/api/goals", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const goals = found.site.goals || [];
        const since = new Date(Date.now() - 6 * DAY_MS).toISOString().slice(0, 10);
        const totals = goals.length ? await PageDay.aggregate([
            { $match: { site_key: found.site.key, goals: { $exists: true } } },
            { $project: { day: 1, hits: { $objectToArray: "$goals" } } },
            { $unwind: "$hits" },
            { $group: { _id: "$hits.k", all: { $sum: "$hits.v" }, week: { $sum: { $cond: [{ $gte: ["$day", since] }, "$hits.v", 0] } } } }
        ]) : [];
        const byGoal = new Map(totals.map(t => [t._id, t]));
        res.json({
            form_goals: hasFeature(found.account, "formGoals"),
            goals: goals.map(goal => {
                const all = byGoal.get(goal.id)?.all || 0, week = byGoal.get(goal.id)?.week || 0;
                return { ...view(goal), reached_last_7_days: week, reached_all_time: all, next_milestone: nextMilestone(all), milestone_this_week: milestoneCrossed(all - week, all) };
            }),
            main_goals: found.site.main_goals || [],
            cap: goalCap(found.account)
        });
    } catch (err) {
        logger.error("goals error:", err);
        res.status(500).json({ error: "couldn't load your goals" });
    }
});

router.post("/api/goals", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const goals = found.site.goals || [];
        const cap = goalCap(found.account);
        if (goals.length >= cap) return res.status(400).json({ error: `your plan allows ${cap} goals per website; remove one or upgrade`, limit_reached: "goals" });
        const parsed = parseGoal(await withSectionDepths(found.site.key, req.body));
        if (parsed.error) return res.status(400).json({ error: parsed.error });
        if (parsed.goal.type === "form" && !hasFeature(found.account, "formGoals")) {
            return res.status(403).json({ error: "form goals are part of Ultra", limit_reached: "plan" });
        }
        const goal = { ...parsed.goal, backfill: "queued", created_at: new Date() };
        found.site.goals = [...goals, goal];
        await found.account.save();
        queueBackfill(found.site.key, goal);
        res.status(201).json(view(goal));
    } catch (err) {
        logger.error("add goal error:", err);
        res.status(500).json({ error: "couldn't save the goal" });
    }
});

router.patch("/api/goals/:id", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const goals = found.site.goals || [];
        const existing = goals.find(g => g.id === req.params.id);
        if (!existing) return res.status(404).json({ error: "that goal isn't there" });
        const before = existing.toObject ? existing.toObject() : existing;
        const body = req.body.match ? await withSectionDepths(found.site.key, { ...req.body, pages: req.body.pages ?? before.pages }) : req.body;
        const parsed = parseGoal({ name: body.name ?? before.name, match: body.match, pages: body.pages, ...("target" in body ? { target: body.target } : {}) }, before);
        if (parsed.error) return res.status(400).json({ error: parsed.error });
        const recheck = matchChanged(before, parsed.goal);
        const reset = before.backfill_reset || JSON.stringify(before.match) !== JSON.stringify(parsed.goal.match);
        const goal = { ...before, ...parsed.goal, ...(recheck ? { backfill: "queued", backfill_reset: reset, measurement_version: (before.measurement_version || 0) + 1 } : {}) };
        found.site.goals = goals.map(g => g.id === goal.id ? goal : g);
        await found.account.save();
        if (recheck) queueBackfill(found.site.key, goal);
        res.json(view(goal));
    } catch (err) {
        logger.error("edit goal error:", err);
        res.status(500).json({ error: "couldn't save the goal" });
    }
});

router.delete("/api/goals/:id", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const goals = found.site.goals || [];
        if (!goals.some(g => g.id === req.params.id)) return res.status(404).json({ error: "that goal isn't there" });
        found.site.goals = goals.filter(g => g.id !== req.params.id);
        found.site.main_goals = (found.site.main_goals || []).filter(m => m.goal !== req.params.id);
        await found.account.save();
        removeGoalMarks(found.site.key, req.params.id).catch(err => logger.error("remove goal marks error:", err));
        res.json({ deleted: true });
    } catch (err) {
        logger.error("delete goal error:", err);
        res.status(500).json({ error: "couldn't remove the goal" });
    }
});

// Section names from a page's pictures, for picking a section goal.
router.get("/api/page-sections", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const page = typeof req.query.page === "string" ? req.query.page : "";
        const shots = await PageShot.find({ site_key: found.site.key, page, "layout.sections.0": { $exists: true } }, { device: 1, "layout.sections.name": 1 }).lean();
        shots.sort((a, b) => (a.device === "desktop" ? -1 : 1) - (b.device === "desktop" ? -1 : 1));
        res.json({ sections: [...new Set(shots.flatMap(s => s.layout.sections.map(x => x.name)))] });
    } catch (err) {
        logger.error("page sections error:", err);
        res.status(500).json({ error: "couldn't load the page's sections" });
    }
});

// Forms sent on the site in the last 30 days, for picking a form goal.
router.get("/api/forms", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const view = await viewFor(found.account, found.site.key);
        const forms = await keptRead(found.site.key, ["forms", view], () => Session.aggregate([
            { $match: within({ site_key: found.site.key, start_time: { $gte: Date.now() - 30 * DAY_MS }, "events.type": "form_submit" }, view) },
            { $unwind: "$events" },
            { $match: { "events.type": "form_submit" } },
            { $group: { _id: { id: "$events.form.id", name: "$events.form.name", action: "$events.form.action" }, sent: { $sum: 1 }, page: { $first: "$page" } } },
            { $sort: { sent: -1 } },
            { $limit: 20 }
        ]));
        res.json(forms.map(f => ({ id: f._id.id || null, name: f._id.name || null, action: f._id.action || null, sent: f.sent, page: f.page })));
    } catch (err) {
        logger.error("forms error:", err);
        res.status(500).json({ error: "couldn't load your forms" });
    }
});

// Buttons and links people actually clicked, so click goals are picked rather than typed.
router.get("/api/clicks", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const view = await viewFor(found.account, found.site.key);
        const clicks = await keptRead(found.site.key, ["clicked", view], () => Session.aggregate([
            { $match: within({ site_key: found.site.key, start_time: { $gte: Date.now() - 30 * DAY_MS }, "events.target": { $type: "object" } }, view) },
            { $unwind: "$events" },
            { $match: { "events.type": { $in: ["click", "tap"] }, "events.target": { $type: "object" } } },
            { $group: { _id: { tag: "$events.target.tag", id: "$events.target.id", text: "$events.target.text", href: "$events.target.href", before_fix: { $ne: [{ $type: "$events.classes" }, "missing"] } }, clicked: { $sum: 1 }, page: { $first: "$page" } } },
            { $match: { $or: [{ "_id.id": { $nin: [null, ""] } }, { "_id.text": { $nin: [null, ""] } }, { "_id.href": { $nin: [null, ""] } }] } },
            { $sort: { clicked: -1 } },
            { $limit: 200 }
        ]));
        const shown = new Map();
        for (const { _id, clicked, page } of clicks) {
            const { before_fix: beforeFix, ...target } = _id;
            const safe = storedTarget(beforeFix ? { target, classes: null } : { target });
            if (!safe || (!safe.id && !safe.text && !safe.href)) continue;
            const key = JSON.stringify([safe.tag, safe.id, safe.text, safe.href]);
            if (shown.has(key)) shown.get(key).clicked += clicked;
            else shown.set(key, { ...safe, clicked, page });
        }
        res.json([...shown.values()].sort((a, b) => b.clicked - a.clicked).slice(0, 40));
    } catch (err) {
        logger.error("clicks error:", err);
        res.status(500).json({ error: "couldn't load your buttons and links" });
    }
});

// The goal a page's header and before-and-after use; null clears it.
router.put("/api/main-goal", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const page = String(req.body.page || "").slice(0, 2000);
        const goalId = req.body.goal ? String(req.body.goal) : null;
        if (!page) return res.status(400).json({ error: "pick a page first" });
        if (goalId && !(found.site.goals || []).some(g => g.id === goalId)) return res.status(404).json({ error: "that goal isn't there" });
        const others = (found.site.main_goals || []).filter(m => m.page !== page);
        found.site.main_goals = goalId ? [...others, { page, goal: goalId }] : others;
        await found.account.save();
        res.json({ page, goal: goalId });
    } catch (err) {
        logger.error("main goal error:", err);
        res.status(500).json({ error: "couldn't save the main goal" });
    }
});

// The goals that apply to a page and how often each was reached; the main goal comes first.
router.get("/api/goal-rates", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const page = String(req.query.page || "");
        if (!page) return res.status(400).json({ error: "pick a page first" });
        const days = daysShown([7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30, await viewFor(found.account, found.site.key));
        const session = { page };
        const goals = (found.site.goals || []).filter(g => appliesTo(g, session) && !isGoalPage(g, session));
        const main = (found.site.main_goals || []).find(m => m.page === page)?.goal;
        const rates = await Promise.all(goals.map(async goal => ({ ...view(goal), main: goal.id === main, ...await goalRate(found.site.key, goal, { page, days }) })));
        rates.sort((a, b) => (b.main - a.main) || (b.reached - a.reached));
        // Site-wide click and form goals show only where they were used, or every page would list them at 0%.
        res.json({ page, days, goals: rates.filter(r => r.main || r.type === "page" || r.reached > 0 || r.pages.length > 0) });
    } catch (err) {
        logger.error("goal rates error:", err);
        res.status(500).json({ error: "couldn't load goal rates" });
    }
});

// Twelve weeks of the page's main goal rate and its best full week.
router.get("/api/goal-trend", requireAuth(), async (req, res) => {
    try {
        const found = await loadSite(req, res);
        if (!found) return;
        const page = String(req.query.page || "");
        if (!page) return res.status(400).json({ error: "pick a page first" });
        const goal = await mainGoalFor(found.site.key, page);
        if (!goal) return res.json({ goal: null, weeks: [], best: null });
        res.json({ goal: view(goal), ...await goalWeeks(found.site.key, goal, { page, sinceDay: (await viewFor(found.account, found.site.key)).sinceDay }) });
    } catch (err) {
        logger.error("goal trend error:", err);
        res.status(500).json({ error: "couldn't load the goal trend" });
    }
});

module.exports = router;
