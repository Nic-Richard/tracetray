const { Session } = require("../db/models");
const { ABANDON_THRESHOLD_MS } = require("../config");
const logger = require("../lib/logger");
const { markAttention } = require("../lib/goalHits");
const { lateVisit } = require("../lib/dayStats");

const COUNTED = { mouse_moves: "mousemove", cursor_pauses: "cursor_pause", clicks: "click", scrolls: "scroll", taps: "tap", scroll_pauses: "scroll_pause", attention_pauses: "attention_pause" };

// Closing never lowers what an earlier final counted.
function closedVisit(session) {
    const events = session.events || [];
    const start = new Date(session.start_time || 0).getTime();
    const last = events.reduce((max, e) => Math.max(max, e.timestamp || 0), 0);
    const end = Math.max(start, last || new Date(session.updated_at || start).getTime());
    const earlier = session.summary || {};
    const onScreen = Number.isFinite(session.visible_ms) ? Math.max(earlier.duration_ms || 0, Math.min(session.visible_ms, Math.max(end, session.updated_at || 0) - start)) : null;
    const summary = {
        duration_ms: onScreen ?? (earlier.duration_ms > 0 ? earlier.duration_ms : end - start),
        total_events: Math.max(events.length, earlier.total_events || 0)
    };
    for (const [field, type] of Object.entries(COUNTED)) summary[field] = Math.max(events.filter(e => e.type === type).length, earlier[field] || 0);
    return { end_time: end, summary };
}

async function finalizeSession(session) {
    const closed = closedVisit(session);
    const write = await Session.updateOne({ _id: session._id, end_time: null, updated_at: session.updated_at ?? null }, { $set: closed });
    if (!write.modifiedCount) return;
    await lateVisit(session.site_key, session.start_time);
    await markAttention(session.site_key, session.session_id);
    logger.debug(`finalized abandoned session ${session.session_id}`);
}

function startSessionCleanupJob() {
    setInterval(async () => {
        try {
            const cutoffMs  = Date.now() - ABANDON_THRESHOLD_MS;
            const abandoned = Session.find({
                end_time: null,
                $or: [
                    { updated_at: { $lt: cutoffMs } },
                    { updated_at: { $exists: false }, start_time: { $lt: cutoffMs } }
                ]
            }).lean().cursor();

            for await (const session of abandoned) {
                try {
                    await finalizeSession(session);
                } catch (err) {
                    logger.error(`cleanup error for session ${session.session_id}:`, err);
                }
            }
        } catch (err) { logger.error("cleanup error:", err); }
    }, 2 * 60 * 1000);
}

module.exports = { startSessionCleanupJob, closedVisit };
