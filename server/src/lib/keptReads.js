// Some dashboard reads work through every recent visit, which takes a while on a busy site. A result that was slow
// to work out is kept for a few minutes. Quick ones are never kept, so smaller sites stay up to date.
const SLOW_MS = 2000;
const KEEP_MS = 5 * 60 * 1000;
const MAX_KEPT = 500;
const kept = new Map();

// `params` must hold everything besides the site that changes the answer, including what the plan lets it show.
async function keptRead(siteKey, params, load, { slowMs = SLOW_MS, now = Date.now } = {}) {
    const key = JSON.stringify([siteKey, params]);
    const hit = kept.get(key);
    if (hit && now() < hit.until) return hit.value;
    const started = now();
    // Held while it loads, so people asking at once share one read.
    const entry = { siteKey, until: Infinity, value: load() };
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value);
    kept.set(key, entry);
    try {
        const value = await entry.value;
        if (now() - started < slowMs) kept.delete(key);
        else entry.until = now() + KEEP_MS;
        return value;
    } catch (err) {
        kept.delete(key);
        throw err;
    }
}

function forgetReads(siteKey) {
    for (const [key, entry] of kept) if (entry.siteKey === siteKey) kept.delete(key);
}

module.exports = { keptRead, forgetReads };
