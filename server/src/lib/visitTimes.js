// end_time can be a number or ISO text.
function withNumericEnd(session) {
    if (typeof session.end_time === "number" || session.end_time == null) return session;
    const end = new Date(session.end_time).getTime();
    return { ...session, end_time: Number.isFinite(end) ? end : null };
}

function screenClock(session) {
    const away = [];
    let from = null;
    for (const e of session.events || []) {
        if (e.type === "hidden" && from === null) from = e.timestamp;
        else if (e.type === "shown" && from !== null) { away.push([from, e.timestamp]); from = null; }
    }
    if (from !== null) away.push([from, Infinity]);
    const start = Number(session.start_time);
    return at => {
        let gone = 0;
        for (const [a, b] of away) gone += Math.max(0, Math.min(at, b) - Math.max(start, a));
        return at - start - gone;
    };
}

// Without visible_ms, the summary's duration is wall-clock time.
function visitMs(session) {
    const counted = session.summary?.duration_ms;
    if (Number.isFinite(session.visible_ms) && Number.isFinite(counted)) return counted;
    return session.end_time ? session.end_time - session.start_time : 0;
}

module.exports = { withNumericEnd, screenClock, visitMs };
