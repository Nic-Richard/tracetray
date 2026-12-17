const { cleanUrl } = require("./privacy");

const COMMON_SECOND_LEVEL_SUFFIXES = new Set([
    "ac.uk", "co.uk", "gov.uk", "ltd.uk", "me.uk", "net.uk", "org.uk", "plc.uk",
    "asn.au", "com.au", "edu.au", "gov.au", "id.au", "net.au", "org.au",
    "ac.nz", "co.nz", "geek.nz", "gen.nz", "kiwi.nz", "maori.nz", "net.nz", "org.nz",
    "ac.jp", "co.jp", "go.jp", "ne.jp", "or.jp",
    "com.br", "net.br", "org.br",
    "com.cn", "net.cn", "org.cn",
    "co.in", "firm.in", "gen.in", "ind.in", "net.in", "org.in",
    "co.za", "net.za", "org.za",
    "com.mx", "net.mx", "org.mx",
    "com.sg", "net.sg", "org.sg",
    "com.tr", "net.tr", "org.tr"
]);

// Each name under these is a different customer, so one can't stand in for another.
const SHARED_HOSTS = new Set([
    "myshopify.com", "wixsite.com", "weebly.com", "webflow.io", "framer.app", "framer.website", "carrd.co", "bubbleapps.io", "lovable.app",
    "github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "web.app", "firebaseapp.com", "herokuapp.com",
    "onrender.com", "fly.dev", "azurewebsites.net", "cloudfront.net", "replit.app", "glitch.me", "surge.sh", "ngrok-free.app",
    "wordpress.com", "blogspot.com", "substack.com", "notion.site", "readthedocs.io", "neocities.org", "squarespace.com"
]);

function getRegistrableDomain(hostname) {
    const normalized = String(hostname || "")
        .toLowerCase()
        .replace(/\.$/, "")
        .replace(/^www\./, "");

    if (!normalized) return null;
    if (normalized === "localhost") return normalized;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalized)) return normalized;
    if (normalized.includes(":")) return normalized;

    const labels = normalized.split(".").filter(Boolean);
    if (labels.length <= 2) return normalized;

    const finalTwo = labels.slice(-2).join(".");
    if ((COMMON_SECOND_LEVEL_SUFFIXES.has(finalTwo) || SHARED_HOSTS.has(finalTwo)) && labels.length >= 3) {
        return labels.slice(-3).join(".");
    }

    return finalTwo;
}

function normalizeTrackingDomain(value) {
    try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol)) return null;
        return getRegistrableDomain(url.hostname);
    } catch {
        return null;
    }
}

// Everything below comes from the visitor's browser, so it's checked before it's stored.
const SUMMARY_FIELDS = ["duration_ms", "total_events", "mouse_moves", "cursor_pauses", "clicks", "scrolls", "taps", "scroll_pauses", "attention_pauses"];
const MAX_PAST_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_AHEAD_MS = 10 * 60 * 1000;
const MAX_DURATION_MS = 24 * 60 * 60 * 1000, MAX_COUNT = 50000;

function visitTime(value, now) {
    return typeof value === "number" && value > now - MAX_PAST_MS && value < now + MAX_AHEAD_MS ? value : now;
}

function cleanSummary(summary, wallMs = MAX_DURATION_MS) {
    if (!summary || typeof summary !== "object") return undefined;
    const count = value => {
        const n = typeof value === "number" || typeof value === "string" ? Number(value) : 0;
        return Number.isFinite(n) ? Math.max(0, n) : 0;
    };
    const most = field => (field === "duration_ms" ? Math.min(MAX_DURATION_MS, wallMs) : MAX_COUNT);
    return Object.fromEntries(SUMMARY_FIELDS.map(f => [f, Math.min(most(f), count(summary[f]))]));
}

const inVisitRange = (value, now) => Number.isFinite(value) && value > now - MAX_PAST_MS && value < now + MAX_AHEAD_MS;

function cleanReferrer(value) {
    return cleanUrl(value);
}

// An engaged visit stayed at least 10 seconds and did something on the page: scrolled, clicked or tapped.
// Time alone isn't enough, since a tab left open counts as a long visit.
const ENGAGED_MS = 10000;
const summaryField = field => ({ $ifNull: [`$summary.${field}`, 0] });
const ENGAGED = { $and: [
    { $gte: [summaryField("duration_ms"), ENGAGED_MS] },
    { $gt: [{ $add: [summaryField("scrolls"), summaryField("clicks"), summaryField("taps")] }, 0] }
] };

const BOT_AGENT = /bot[\/;-]|crawl|spider|slurp|headless|lighthouse|pagespeed|prerender|phantomjs|facebookexternalhit|python-requests|curl\/|wget/i;
const isBot = userAgent => !userAgent || BOT_AGENT.test(userAgent);

module.exports = { getRegistrableDomain, SHARED_HOSTS, normalizeTrackingDomain, visitTime, inVisitRange, cleanSummary, cleanReferrer, ENGAGED, isBot };
