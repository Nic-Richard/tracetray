// What the screen draws beside an answer. It is built from the lookup result the model was given (already masked),
// never from the model's own text, so the picture always matches the numbers the answer rests on.
const MAX_ROWS = 6;

const share = (n, total) => (total > 0 ? Math.round((n / total) * 100) : 0);
const text = (value, max = 80) => String(value ?? "").slice(0, max);
const whole = value => (Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);

function bars(title, rows, unit) {
    const shown = rows.filter(r => r.label && r.value > 0).slice(0, MAX_ROWS);
    return shown.length ? { kind: "bars", title, unit: unit || null, rows: shown } : null;
}

function chartFor(name, data) {
    if (!data || typeof data !== "object") return null;
    switch (name) {
        case "list_pages":
            return Array.isArray(data) ? bars("Visits per page", data.map(p => ({ label: text(p.page), value: whole(p.sessions) }))) : null;
        case "get_pages_in_group":
            return bars("Visits per page in the group", (data.busiest || []).map(p => ({ label: text(p.page), value: whole(p.sessions) })));
        case "get_overview": {
            const s = data.sessions;
            return s ? bars("Visits by device", [{ label: "Desktop", value: whole(s.desktop) }, { label: "Phones", value: whole(s.mobile) }]) : null;
        }
        case "get_traffic_trend": {
            const series = Array.isArray(data.series) ? data.series.slice(-90) : [];
            return series.length ? { kind: "days", title: "Visits per day", rows: series.map(d => ({ label: text(d.date, 10), desktop: whole(d.desktop), mobile: whole(d.mobile) })) } : null;
        }
        case "get_top_clicks":
            return Array.isArray(data) ? bars("Clicks and taps", data.map(c => ({ label: text(c.text || c.href || c.id || c.tag), value: whole(c.count) }))) : null;
        case "get_traffic_sources":
            return bars("Visits by source", (data.sources || []).map(s => ({ label: text(s.source), value: whole(s.count) })));
        case "get_goals":
            return bars("Visits that reached each goal", (data.goals || []).map(g => ({ label: text(g.goal), value: share(g.reached, g.visits), note: `${whole(g.reached)} of ${whole(g.visits)}` })), "%");
        case "get_visitor_journeys":
            return bars("Where visits begin", (data.top_entries || []).map(e => ({ label: text(e.page), value: whole(e.count) })));
        case "get_ux_trends": {
            const points = Array.isArray(data.points) ? data.points : [];
            return points.length ? { kind: "weeks", title: "Visits per week", rows: points.map(p => ({ label: text(p.week_start, 10), value: whole(p.visits) })) } : null;
        }
        case "get_attention": {
            const z = data.zone_breakdown;
            return z ? bars("Where attention went on the page", [{ label: "Top third", value: Math.round((z.top || 0) * 100) }, { label: "Middle third", value: Math.round((z.middle || 0) * 100) }, { label: "Bottom third", value: Math.round((z.bottom || 0) * 100) }], "%") : null;
        }
        default:
            return null;
    }
}

function noteEvidence(list, name, input, data) {
    const page = typeof input.page === "string" && input.page.length <= 300 ? input.page : null;
    const days = Number.isInteger(input.days) && input.days >= 1 && input.days <= 90 ? input.days : null;
    const period = input.month || input.weeks ? String(input.month || input.weeks) : undefined;
    if (list.some(e => e.name === name && e.page === page && e.days === days && e.period === period)) return;
    list.push({ name, page, days, chart: chartFor(name, data), ...(period ? { period } : {}) });
}

module.exports = { noteEvidence, chartFor };
