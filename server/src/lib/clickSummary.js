const { Session } = require("../db/models");
const logger = require("./logger");
const { RECENT_SESSION_LIMIT } = require("../config");
const { storedClickLabel, storedTarget } = require("./privacy");
const { within } = require("./planView");

// Across a page group one link points somewhere different on each page, so there it goes by its label.
function mergeByLabel(rows) {
    const merged = new Map();
    rows.forEach((row, i) => {
        const key = row.href ? `${String(row.tag).toLowerCase()}::${row.text}` : i;
        const seen = merged.get(key);
        if (!seen) return merged.set(key, { ...row });
        seen.count += row.count;
        seen.destinations = (seen.destinations || 1) + 1;
        seen.href = null;
        seen.id = null;
    });
    return [...merged.values()];
}

async function getClickSummary(siteKey, page, limit = 15, view = null) {
    try {
        const pageFilter = page && page !== "all" ? { page } : {};
        const sessions = await Session.find(
            within({ site_key: siteKey, ...pageFilter, end_time: { $ne: null }, events_trimmed_at: { $exists: false }, $or: [{ "summary.mouse_moves": { $gt: 0 } }, { "summary.taps": { $gt: 0 } }] }, view),
            { events: 1, _id: 0 }
        ).sort({ start_time: -1 }).limit(RECENT_SESSION_LIMIT).lean();

        const counts = {};
        for (const s of sessions) {
            for (const e of (s.events || [])) {
                if (e.type !== "click" && e.type !== "tap") continue;
                // Newer clicks name the link or button they belong to; older ones only the element itself.
                const target = e.target && typeof e.target === "object" ? e.target : null;
                const text = (storedClickLabel(e) || "").slice(0, 40).trim();
                if (!text) continue;
                const tag = (target ? target.tag : e.tag) || "?";
                const stored = storedTarget(e);
                const href = stored?.href || null;
                const key = href ? `href::${href}` : `${String(tag).toLowerCase()}::${text}`;
                if (!counts[key]) counts[key] = { text, tag, href, id: stored?.id || null, count: 0 };
                counts[key].count++;
            }
        }
        const rows = Object.values(counts);
        return (/\/:[^/]/.test(page || "") ? mergeByLabel(rows) : rows).sort((a, b) => b.count - a.count).slice(0, limit);
    } catch (err) {
        logger.error("click summary error:", err);
        return [];
    }
}

module.exports = { getClickSummary, mergeByLabel };
