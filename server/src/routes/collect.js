const express = require("express");
const router = express.Router();
const { Account, Session } = require("../db/models");
const { ensureAccountSites } = require("../lib/siteAccount");
const { normalizeTrackingDomain, visitTime, inVisitRange, cleanSummary, cleanReferrer, isBot } = require("../lib/tracking");
const logger = require("../lib/logger");
const { groupPage } = require("../lib/pageGroups");
const { countPending } = require("../lib/pageDays");
const { overVisitAllowance } = require("../lib/limits");
const { detailRate, inSample } = require("../lib/sampling");
const { markBatch, markAttention } = require("../lib/goalHits");
const { visitorIdFor } = require("../lib/visitorId");
const { startCollection } = require("../lib/collectionState");
const { cleanEvents, cleanUrl, eventsForGoals } = require("../lib/privacy");
const { ownAddress, siteDomain } = require("../lib/siteAddress");

const RATE_WINDOW_MS = 60 * 1000;
// About 60 people reading at once behind one office address. Bytes are capped too, since masking costs CPU by size.
const RATE_LIMIT = 1200, RATE_BYTES = 12 * 1024 * 1024;
const UNSIZED_BYTES = 64 * 1024;
const MAX_BATCH_NUMBER = 100000;
const SESSION_ID = /^[\w.-]{1,100}$/;
const MAX_BATCH_EVENTS = 2000;
const ACTIVITY_SLACK_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 2 * 60 * 1000;
const MAX_SESSION_EVENTS = 30000;
const MAX_VISIBLE_MS = 24 * 60 * 60 * 1000;
const requestsByIp = new Map();

function overRateLimit(ip, bytes) {
    const now = Date.now();
    if (requestsByIp.size > 50000) {
        for (const [key, entry] of requestsByIp) if (entry.resetAt <= now) requestsByIp.delete(key);
    }
    const entry = requestsByIp.get(ip);
    if (!entry || entry.resetAt <= now) {
        requestsByIp.set(ip, { count: 1, bytes, resetAt: now + RATE_WINDOW_MS });
        return bytes > RATE_BYTES;
    }
    entry.count += 1;
    entry.bytes += bytes;
    return entry.count > RATE_LIMIT || entry.bytes > RATE_BYTES;
}

// Every tracker batch needs its site's account; a short cache saves a lookup per request, including for
// unknown keys. Plan, goal and group changes reach tracking within ACCOUNT_CACHE_MS.
const ACCOUNT_CACHE_MS = 30 * 1000;
const accountCache = new Map();

async function accountFor(siteKey) {
    const hit = accountCache.get(siteKey);
    if (hit && Date.now() - hit.at < ACCOUNT_CACHE_MS) return hit.account;
    const account = await Account.findOne({ deletion_requested_at: null, $or: [{ site_key: siteKey }, { "sites.key": siteKey }] });
    if (account) await ensureAccountSites(account);
    if (accountCache.size > 10000) accountCache.clear();
    accountCache.set(siteKey, { at: Date.now(), account });
    return account;
}

router.post("/collect", async (req, res) => {
    let finishCollection;
    try {
        if (overRateLimit(req.ip, Number(req.get("content-length")) || UNSIZED_BYTES)) return res.sendStatus(429);
        if (isBot(req.get("user-agent"))) return res.sendStatus(204);

        const data = req.body || {};
        const asText = value => (typeof value === "string" ? value : "");
        const siteKey = asText(data.key).trim().slice(0, 64);
        const sessionId = asText(data.session_id).trim().slice(0, 100);
        const received = (Array.isArray(data.events) ? data.events.slice(0, MAX_BATCH_EVENTS) : [])
            .filter(e => e && typeof e === "object" && !Array.isArray(e) && typeof e.type === "string");
        const originDomain = normalizeTrackingDomain(req.headers.origin);
        const pageDomain = normalizeTrackingDomain(data.page);
        const trackingDomain = originDomain || pageDomain;

        if (!siteKey || !SESSION_ID.test(sessionId) || !trackingDomain) return res.sendStatus(204);
        if (originDomain && pageDomain && originDomain !== pageDomain) return res.sendStatus(204);

        finishCollection = startCollection(siteKey);
        let account = await accountFor(siteKey);
        if (!account) return res.sendStatus(204);

        let site = account.sites.find(item => item.key === siteKey);
        if (!site) return res.sendStatus(204);

        if (!site.domain) {
            // An address the owner gave decides who can claim the key.
            const own = ownAddress(site), expected = siteDomain(site);
            if (expected && expected !== trackingDomain) return res.sendStatus(204);
            await Account.updateOne(
                {
                    _id: account._id,
                    sites: {
                        $elemMatch: {
                            key: siteKey,
                            $or: [
                                { domain: { $exists: false } },
                                { domain: null },
                                { domain: "" }
                            ]
                        }
                    }
                },
                {
                    $set: {
                        "sites.$.domain": trackingDomain,
                        "sites.$.url": own ? own.origin : new URL(originDomain ? req.headers.origin : data.page).origin
                    }
                }
            );

            accountCache.delete(siteKey);
            account = await accountFor(siteKey);
            site = account?.sites.find(item => item.key === siteKey);
        }

        if (!site || siteDomain(site) !== trackingDomain) return res.sendStatus(204);

        // Masking costs CPU, so it waits until the key and domain check out.
        const address = cleanUrl(data.page);
        if (!address) return res.sendStatus(204);
        const now = Date.now();
        let clockOffset = 0;
        const skewed = Number.isFinite(data.sent_at) && Math.abs(now - data.sent_at) > CLOCK_SKEW_MS;
        // A visit's first batch sets its start and clock: delivery time would jitter them, and a tab open for days is out of range.
        const known = skewed || !inVisitRange(data.start_time, now)
            ? await Session.findOne({ site_key: siteKey, session_id: sessionId }, { clock_offset: 1, start_time: 1, _id: 0 }).lean() : null;
        if (skewed) clockOffset = known ? known.clock_offset || 0 : now - data.sent_at;
        const onOurClock = value => (clockOffset && Number.isFinite(value) ? value + clockOffset : value);
        const events = cleanEvents(received.map(e => (clockOffset ? { ...e, timestamp: onOurClock(e.timestamp) } : e)))
            .filter(e => inVisitRange(e.timestamp, now));

        const isFinal = !!data.end_time;
        isFinal
            ? logger.debug(`final  key=${siteKey}  session=${sessionId}  duration=${cleanSummary(data.summary)?.duration_ms}ms`)
            : logger.debug(`batch  key=${siteKey}  session=${sessionId}  events=${received.length}`);

        const { page, path } = groupPage(address, site.page_groups || []);
        const deviceType = data.device_type === "mobile" ? "mobile" : "desktop";

        // In production an account with no plan only keeps collecting during its 30-day hold.
        if (account.plan === "none" && !account.delete_after) return res.sendStatus(204);

        // Past the plan's monthly visits a visit keeps its summary but not its raw events. Busy pages keep
        // full detail for a sample of visits; the rest keep only clicks, taps and sent forms, which goals need.
        const overAllowance = await overVisitAllowance(account);
        const detailed = !overAllowance && inSample(sessionId, await detailRate(account, siteKey, page));
        const keptEvents = overAllowance ? [] : detailed ? events : events.filter(e => e?.type === "click" || e?.type === "tap" || e?.type === "form_submit");

        // Worked out here rather than sent by the tracker, which stores nothing on the visitor's device.
        // A visit keeps the ID from its first batch, even if it runs past midnight.
        const visitorId = await visitorIdFor({ siteKey, ip: req.ip, userAgent: req.get("user-agent"), language: req.get("accept-language") });

        // Kept outside the raw events so it outlives them (they're trimmed after RAW_EVENT_RETENTION_DAYS).
        // Only scrolls and measured page loads count: other events can carry measurements taken before the page loaded.
        const depths = events.filter(e => e.type === "scroll" || (e.type === "page_load" && e.measured === true))
            .map(e => e.scroll_depth).filter(d => typeof d === "number" && d >= 0 && d <= 1);

        const startTime = Number.isFinite(known?.start_time) ? known.start_time : visitTime(onOurClock(data.start_time), now);
        const endTime = data.end_time === undefined || data.end_time === null ? undefined : Math.max(startTime, visitTime(onOurClock(data.end_time), now));

        const highest = {};
        if (depths.length) highest.max_scroll_depth = Math.max(...depths);
        if (Number.isFinite(data.visible_ms)) highest.visible_ms = Math.min(MAX_VISIBLE_MS, Math.max(0, Math.min(data.visible_ms, (endTime ?? now) - startTime + 1000)));
        const batch = Number.isInteger(data.batch) && data.batch > 0 && data.batch <= MAX_BATCH_NUMBER ? data.batch : null;
        const clicks = events.filter(e => e.type === "click" || e.type === "tap").length;
        const ending = { end_time: endTime, summary: cleanSummary(data.summary, (endTime ?? now) - startTime + 1000) };
        // A batch already stored matches nothing, so its insert hits the unique index.
        const save = () => Session.updateOne(
            { site_key: siteKey, session_id: sessionId, ...(batch ? { batches: { $ne: batch } } : {}) },
            {
                ...(Object.keys(highest).length ? { $max: highest } : {}),
                $set: {
                    site_key: siteKey,
                    device_type: deviceType,
                    referrer: cleanReferrer(data.referrer),
                    page,
                    page_path: path,
                    ...(batch ? {} : ending),
                    detailed,
                    updated_at: Date.now()
                },
                $setOnInsert: { visitor_id: visitorId, start_time: startTime, clock_offset: clockOffset, uncounted: true },
                ...(clicks ? { $inc: { uncounted_clicks: clicks } } : {}),
                // A positive $slice keeps a session's first events and drops anything past the cap.
                $push: { events: { $each: keptEvents, $slice: MAX_SESSION_EVENTS } },
                ...(batch ? { $addToSet: { batches: batch } } : {})
            },
            { upsert: true }
        );
        // A retried batch can arrive after later ones, and its end and summary are older than theirs.
        const finish = async () => {
            if (!batch || endTime === undefined) return;
            await Session.updateOne({ site_key: siteKey, session_id: sessionId, batches: { $not: { $gt: batch } } }, { $set: ending });
        };
        const mark = async isNew => {
            // Goals read every event in the batch, so visits past the plan's allowance still count.
            // They match the unmasked events, and only the IDs of goals reached are stored from them.
            await markBatch(site, { session_id: sessionId, page, page_path: path, start_time: startTime, visitor_id: visitorId }, eventsForGoals(received), isNew);
            if (isFinal) await markAttention(siteKey, sessionId, site.goals || []);
        };
        let write;
        try {
            write = await save();
        } catch (err) {
            if (err?.code !== 11000) throw err;
            // Two batches can race to create a visit, so only a second refusal means a duplicate.
            try {
                write = await save();
            } catch (again) {
                if (again?.code !== 11000) throw again;
                // The first delivery can fail after saving, so whatever it didn't get to is done now.
                await finish();
                await countPending(siteKey, sessionId);
                await mark(true);
                return res.sendStatus(200);
            }
        }

        await finish();
        if (endTime === undefined) {
            const latest = events.reduce((max, e) => (e.timestamp <= now + ACTIVITY_SLACK_MS ? Math.max(max, e.timestamp) : max), 0);
            if (latest) await Session.updateOne({ site_key: siteKey, session_id: sessionId, end_time: { $type: "number", $lt: latest } }, { $unset: { end_time: 1 } });
        }

        if (write.upsertedCount === 1 || clicks) await countPending(siteKey, sessionId);

        await mark(write.upsertedCount === 1);

        res.sendStatus(200);
    } catch (err) {
        logger.error("collect error:", err);
        res.sendStatus(500);
    } finally {
        finishCollection?.();
    }
});

module.exports = router;
