// end_time can be a number or ISO text.
function withNumericEnd(session) {
    if (typeof session.end_time === "number" || session.end_time == null) return session;
    const end = new Date(session.end_time).getTime();
    return { ...session, end_time: Number.isFinite(end) ? end : null };
}

function screenClock(session) {
    const start = Number(session.start_time);
    // Batches can be stored out of order, and anyone can send thousands of toggles.
    const toggles = (session.events || []).filter(e => e.type === "hidden" || e.type === "shown").sort((a, b) => a.timestamp - b.timestamp);
    const from = [], to = [], goneBefore = [];
    let hidden = null, total = 0;
    const close = until => {
        const begins = Math.max(start, hidden);
        if (until > begins) {
            from.push(begins);
            to.push(until);
            goneBefore.push(total);
            total += until - begins;
        }
        hidden = null;
    };
    for (const e of toggles) {
        if (e.type === "hidden" && hidden === null) hidden = e.timestamp;
        else if (e.type === "shown" && hidden !== null) close(e.timestamp);
    }
    if (hidden !== null) close(Infinity);
    return at => {
        let low = 0, high = from.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (from[middle] < at) low = middle + 1;
            else high = middle;
        }
        const i = low - 1;
        return at - start - (i < 0 ? 0 : goneBefore[i] + Math.min(at, to[i]) - from[i]);
    };
}

// Without visible_ms, the summary's duration is wall-clock time.
function visitMs(session) {
    const counted = session.summary?.duration_ms;
    if (Number.isFinite(session.visible_ms) && Number.isFinite(counted)) return counted;
    return session.end_time ? session.end_time - session.start_time : 0;
}

module.exports = { withNumericEnd, screenClock, visitMs };
