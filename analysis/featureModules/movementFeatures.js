// Cursor movement and hesitation features.

module.exports = function movementFeatures(session) {

    const events = session.events || [];
    const moves = events.filter(e => e.type === "mousemove");
    const clickEvents = events.filter(e => e.type === "click");
    const pauseEvents = events.filter(e => e.type === "cursor_pause");

    let totalDistance = 0, movingDistance = 0, movingMs = 0, movingSteps = 0;
    let previous = null;
    for (const e of events) {
        if (e.type === "cursor_pause" || e.type === "hidden") {
            if (previous) previous = { ...previous, paused: true };
            continue;
        }
        if (e.type !== "mousemove") continue;
        if (previous) {
            const distance = Math.hypot(e.x - previous.x, e.y - previous.y);
            const ms = e.timestamp - previous.timestamp;
            if (Number.isFinite(distance)) {
                totalDistance += distance;
                if (!previous.paused && ms > 0) {
                    movingDistance += distance;
                    movingMs += ms;
                    movingSteps++;
                }
            }
        }
        previous = e;
    }

    const waits = [];
    for (const click of clickEvents) {
        if (Number.isFinite(click.still)) { waits.push(click.still); continue; }
        let last = null;
        for (const e of [...moves, ...pauseEvents]) if (e.timestamp <= click.timestamp && (last === null || e.timestamp > last)) last = e.timestamp;
        if (last !== null) waits.push(click.timestamp - last);
    }

    const avgMoveInterval = movingSteps ? movingMs / movingSteps : 0;
    const avgCursorVelocity = movingMs ? movingDistance / movingMs : 0;
    const dwellBeforeClick = waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : 0;

    return {
        total_cursor_distance: totalDistance,
        avg_move_interval: avgMoveInterval,
        avg_cursor_velocity: avgCursorVelocity,
        dwell_before_click: dwellBeforeClick
    };
};
