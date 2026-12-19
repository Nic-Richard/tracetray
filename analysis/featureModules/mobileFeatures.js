// Touch and attention features for mobile sessions.
const { visitMs } = require("../../server/src/lib/visitTimes");

module.exports = function mobileFeatures(session) {
    const events = session.events || [];
    const taps = events.filter(e => e.type === "tap");
    const attentionPauses = events.filter(e => e.type === "attention_pause");

    const durationMs = visitMs(session);
    const durationS = durationMs / 1000 || 1;

    const pauseDurations = attentionPauses
        .map(e => e.duration || 0)
        .filter(duration => duration > 0);

    const tapDwells = attentionPauses
        .filter(e => e.ended_by === "tap")
        .map(e => e.duration || 0)
        .filter(duration => duration > 0);

    return {
        taps: taps.length,
        attention_pauses: attentionPauses.length,
        tap_rate: taps.length / durationS,
        attention_pause_rate: attentionPauses.length / durationS,
        avg_attention_pause_ms: pauseDurations.length > 0
            ? pauseDurations.reduce((sum, duration) => sum + duration, 0) / pauseDurations.length
            : null,
        dwell_before_tap: tapDwells.length > 0
            ? tapDwells.reduce((sum, duration) => sum + duration, 0) / tapDwells.length
            : 0
    };
};
