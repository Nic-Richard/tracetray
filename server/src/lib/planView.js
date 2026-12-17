const { lockedPages, limitsFor } = require("./limits");

const DAY_MS = 24 * 60 * 60 * 1000;

function buildView({ historyDays = null, hidden = [], now = Date.now() } = {}) {
    const since = historyDays ? (Math.floor(now / DAY_MS) - (historyDays - 1)) * DAY_MS : null;
    return { historyDays, since, sinceDay: since === null ? null : new Date(since).toISOString().slice(0, 10), hidden };
}

async function viewFor(account, siteKey, now = Date.now()) {
    const prefix = `${siteKey}|`;
    const hidden = [...await lockedPages(account)].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
    return buildView({ historyDays: limitsFor(account)?.historyDays ?? null, hidden, now });
}

// One page was checked against the lock already, so only site-wide reads leave locked pages out.
function within(filter, view) {
    if (!view) return filter;
    const and = [];
    if (view.since !== null) and.push({ start_time: { $gte: view.since } });
    if (view.hidden.length && typeof filter.page !== "string") and.push({ page: { $nin: view.hidden } });
    return and.length ? { ...filter, $and: [...(filter.$and || []), ...and] } : filter;
}

const countsOnly = view => (view ? { ...view, hidden: [] } : view);

const daysShown = (days, view) => (view?.historyDays ? Math.min(days ?? view.historyDays, view.historyDays) : days);

module.exports = { buildView, viewFor, within, countsOnly, daysShown };
