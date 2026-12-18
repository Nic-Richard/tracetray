// Masks again on the server, since cached trackers and forged requests may not. Every pattern is bounded, since
// anyone can send these strings.

const EMAIL = /[^\s@<>()[\]",;:\/\\=?#&]{1,64}(?:@\s?|%40)(?!\d{1,2}x?(?:\.[\w-]{1,20}){0,4}\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js)\b)(?:[^\s@<>()[\]"',;:\/\\=?#&.!%]{1,63}\.){1,8}(?!(?:png|jpe?g|gif|svg|webp|avif|ico|css|js)\b)(?:xn--[a-z0-9]{2,20}|[a-z¡-￿]{2,24})/gi;
const JWT = /eyJ(?:[\w-]{8,1000}\.[\w-]{8,1000}(?:\.[\w-]*)?|(?:hbGciOi|0eXAiOi)[\w.-]*)/g;
const LONG_RUN = /[A-Za-z0-9]{32,}/g;
const LONG_NUMBER = /\d(?:[ .-]?\d){11,}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAMED_SECRET = /(?:^|[;&?#])[\w.-]{0,20}(?:token|secret|passw(?:or)?d|session(?:id)?|code|key|sig|signature|otp|auth)=/i;
// After one of these, a segment shaped like a token is a secret, along with any ID between the two.
const SECRET_AFTER = /^(?:reset|password|reset[-_]?password|password[-_]?reset|set[-_]?password|magic|magic[-_]?link|verify|verify[-_]?email|verification|confirm|confirm[-_]?email|confirmation|activate|activation|invite|invites|invitation|invitations|token|unsubscribe|recover|recovery|otp)$/i;
const WORD = /^[a-z]{1,15}(?:[-_][a-z]{1,15}){0,5}$/;
const SLUG = /^[a-z]{2,}\d{0,2}(?:[-_](?:[a-z]{2,}\d{0,2}|\d{1,2}))*(?:\.html?)?$/;
const TITLE_SLUG = /^[A-Za-z]{2,}(?:[-_](?:[A-Za-z]{2,}|\d{1,2}))+$/;
const HOST_OR_SCHEME = /^(?:[\w-]+(?:\.[\w-]+)*(?::\d{1,5})?|[a-z][a-z0-9+.-]*:|\[[0-9a-f:]+\](?::\d{1,5})?)$/i;
const PLACEHOLDER = /^:[a-z][a-z0-9_]{0,30}$/i;

// The email pattern is the costly one, so it only runs where there's an @ to find.
const maskEmails = (value, mask) => (/@|%40/.test(value) ? value.replace(EMAIL, mask) : value);

function maskSecrets(value) {
    return maskEmails(value, "[email]").replace(JWT, "[token]")
        .replace(LONG_RUN, run => (/\d/.test(run) && /[a-z]/i.test(run) ? "[token]" : run));
}

// Element IDs keep long numbers: they tell one product's button from another's.
function maskId(value, max = 120) {
    if (typeof value !== "string") return null;
    return maskSecrets(value.slice(0, max * 2)).slice(0, max) || null;
}

function maskText(value, max = 80) {
    if (typeof value !== "string") return null;
    const text = value.slice(0, max * 20).replace(/\s+/g, " ").trim().slice(0, max * 4);
    return maskSecrets(text).replace(LONG_NUMBER, "[number]").slice(0, max) || null;
}

function isToken(segment) {
    if (NAMED_SECRET.test(segment) || maskSecrets(segment) !== segment) return true;
    return segment.length >= 32 && !UUID.test(segment) && /[a-z]/.test(segment) && /[A-Z]/.test(segment) && /\d/.test(segment)
        && segment.split(/[-_.]/).length <= 5 && /[A-Za-z0-9]{12}/.test(segment);
}

function secretShaped(segment) {
    if (/\d/.test(segment)) return segment.length >= 4 && !SLUG.test(segment) && !TITLE_SLUG.test(segment);
    return /^[A-Za-z]{8,}$/.test(segment) && (segment.length >= 20 || (segment.match(/[a-z][A-Z]/g) || []).length >= 3);
}

// decodeURIComponent throws on each bad segment, which is slow enough to abuse.
function decodeSegment(raw) {
    if (!raw.includes("%") || /%(?![0-9a-f]{2})/i.test(raw)) return raw;
    const text = raw.replace(/(?:%[0-9a-f]{2})+/gi, run => Buffer.from(run.replace(/%/g, ""), "hex").toString());
    return text.includes("\uFFFD") ? raw : text;
}

function maskPath(path) {
    const out = [];
    let keyword = null, filled = 0;
    for (const raw of String(path).split("/")) {
        out.push(raw);
        if (!raw || raw === "#" || raw === "#!" || PLACEHOLDER.test(raw)) continue;
        const segment = decodeSegment(raw);
        const at = out.length - 1;
        if (maskEmails(segment, "") !== segment) { out[at] = ":email"; continue; }
        const underKeyword = keyword !== null && secretShaped(segment);
        if (underKeyword || isToken(segment)) {
            out[at] = ":token";
            if (underKeyword) {
                for (let i = Math.max(keyword + 1, filled); i < at; i++) {
                    if (out[i] && !PLACEHOLDER.test(out[i]) && !WORD.test(out[i])) out[i] = ":token";
                }
                filled = at;
            }
        } else if (SECRET_AFTER.test(segment)) {
            keyword = at;
        }
    }
    return out.join("/");
}

function cleanUrl(value) {
    if (typeof value !== "string") return null;
    let url;
    try { url = new URL(value.slice(0, 4000)); } catch { return null; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const route = /^#!?\//.test(url.hash) ? url.hash.split("?")[0] : "";
    return (url.origin + maskPath(url.pathname + route)).slice(0, 2000);
}

function cleanDestination(value) {
    if (typeof value !== "string") return null;
    const destination = value.slice(0, 500);
    if (destination.startsWith("/")) return maskPath(destination.split(destination.startsWith("/#") ? "?" : /[?#]/)[0]);
    return HOST_OR_SCHEME.test(destination) && destination.length <= 253 ? destination : null;
}

// Caps the masking work one batch can ask for.
const MAX_DESCRIBED = 60;
const EVENT_TYPES = new Set(["page_load", "mousemove", "cursor_pause", "click", "tap", "scroll", "scroll_pause", "attention_pause", "form_submit", "hidden", "shown"]);
const PIXELS = [-1e7, 1e7], SIZE = [1, 1e7], SPAN_MS = [0, 24 * 60 * 60 * 1000];
const NUMBER_FIELDS = Object.entries({
    timestamp: [0, 8.64e15], x: PIXELS, y: PIXELS, py: PIXELS, from: PIXELS, to: PIXELS, delta: PIXELS, viewport_midpoint: PIXELS,
    page_height: SIZE, viewport_height: SIZE, delta_t: SPAN_MS, still: SPAN_MS, duration: SPAN_MS, scroll_depth: [0, 1]
});
const ENDED_BY = new Set(["scroll", "tap", "session_end"]);
const TAG = /^[a-z][\w:-]{0,39}$/i;
const NEVER_LABELLED = new Set(["LABEL", "TEXTAREA", "SELECT", "OPTION"]);
const ALWAYS_BUTTONS = new Set(["A", "BUTTON", "SUMMARY"]);

const cleanTag = value => (typeof value === "string" && TAG.test(value) ? value : null);

// Events with `classes` come from older cached trackers, which can't say whether a click was inside an editor,
// so none of their text, IDs or links are stored.
function cleanTarget(target, oldTracker) {
    if (!target || typeof target !== "object" || Array.isArray(target)) return null;
    const tag = cleanTag(target.tag);
    if (oldTracker) return { tag, id: null, text: null, href: null };
    const labelled = tag && !NEVER_LABELLED.has(tag.toUpperCase());
    return { tag, id: maskId(target.id), text: labelled ? maskText(target.text) : null, href: cleanDestination(target.href) };
}

// Rebuilt from known fields, so anything else a browser sends is never stored.
function cleanEvent(event, described = true) {
    if (!event || typeof event !== "object" || Array.isArray(event) || !EVENT_TYPES.has(event.type)) return null;
    const out = { type: event.type };
    for (const [field, [low, high]] of NUMBER_FIELDS) {
        const value = event[field];
        if (Number.isFinite(value) && value >= low && value <= high) out[field] = value;
    }
    if (typeof event.measured === "boolean") out.measured = event.measured;
    if (ENDED_BY.has(event.ended_by)) out.ended_by = event.ended_by;
    if (event.type === "click" || event.type === "tap") {
        out.tag = cleanTag(event.tag);
        if (event.field === true) out.field = true;
        const oldTracker = "classes" in event;
        out.id = described && !oldTracker ? maskId(event.id) : null;
        out.target = described ? cleanTarget(event.target, oldTracker) : null;
    }
    if (described && event.type === "form_submit" && event.form && typeof event.form === "object") {
        out.form = { id: maskId(event.form.id), name: maskId(event.form.name), action: cleanDestination(event.form.action) };
    }
    return out;
}

function cleanEvents(events) {
    let described = 0;
    return events.map(event => {
        const named = event?.type === "click" || event?.type === "tap" || event?.type === "form_submit";
        return cleanEvent(event, !named || ++described <= MAX_DESCRIBED);
    }).filter(Boolean);
}

// Goals match the text as received. It is never stored.
function eventsForGoals(events) {
    const cut = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);
    const out = [];
    for (const e of events) {
        if (out.length >= MAX_DESCRIBED) break;
        if (e.type === "click" || e.type === "tap") {
            const target = e.target && typeof e.target === "object"
                ? { tag: cut(e.target.tag, 40), id: cut(e.target.id, 240), text: cut(e.target.text, 320), href: cut(e.target.href, 2000) } : null;
            out.push({ type: e.type, tag: cut(e.tag, 40), id: cut(e.id, 240), text: cut(e.text, 320), target });
        } else if (e.type === "form_submit" && e.form && typeof e.form === "object") {
            out.push({ type: e.type, form: { id: cut(e.form.id, 240), name: cut(e.form.name, 240), action: cut(e.form.action, 2000) } });
        }
    }
    return out;
}

// Events with `classes`, or without a `target`, only show a button or link's own label.
function storedClickLabel(event) {
    const named = event.target && typeof event.target === "object";
    if (!named && "target" in event) return null;
    const source = named ? event.target : event;
    const tag = String(source.tag || "").toUpperCase();
    const beforeFix = !named || "classes" in event;
    if (NEVER_LABELLED.has(tag) || (beforeFix && !ALWAYS_BUTTONS.has(tag))) return null;
    // A label cut at 50 or 80 characters can end in part of an email.
    const text = beforeFix && typeof source.text === "string" ? source.text.slice(0, 200).replace(/\S{1,64}@\S*$/, "[email]") : source.text;
    return maskText(text);
}

function storedTarget(event) {
    if (!event.target || typeof event.target !== "object") return null;
    const beforeFix = "classes" in event;
    return { tag: event.target.tag || null, id: beforeFix ? null : event.target.id || null, text: storedClickLabel(event),
        href: beforeFix ? cleanDestination(event.target.href) : event.target.href || null };
}

// Without `labels_checked`, a saved label's source is unknown.
function scrubSavedAnalysis(result) {
    if (!result || result.labels_checked) return result;
    const clicked = fact => typeof fact === "string" && fact.startsWith("Clicked “");
    const scrub = part => {
        if (!part) return part;
        const out = { ...part };
        if (part.clusters) out.clusters = part.clusters.map(c => (c.top_clicks ? { ...c, top_clicks: c.top_clicks.map(t => ({ ...t, text: null, id: null })) } : c));
        if (part.goal_patterns) {
            out.goal_patterns = { ...part.goal_patterns, patterns: (part.goal_patterns.patterns || []).filter(p => !clicked(p.fact)), early: (part.goal_patterns.early || []).filter(p => !clicked(p.fact)),
                levers: Object.fromEntries(Object.entries(part.goal_patterns.levers || {}).filter(([, lever]) => !clicked(lever?.fact))) };
        }
        return out;
    };
    const out = scrub(result);
    if (result.mobile) out.mobile = scrub(result.mobile);
    if (result.click_summary) out.click_summary = [];
    return out;
}

// Addresses and dates keep their digits, so Ask can look them up again. A card number isn't a date.
const MODEL_NUMBER = /(https?:\/\/\S+|(?<!\S)\/\S*|\b(?:19|20)\d\d-(?:0[1-9]|1[0-2])-[0-3]\d(?![.-]?\d))|\d(?:[ .-]?\d){11,}/g;

// Stored data isn't all masked, so everything is masked again before it goes to the AI model.
function maskForModel(value) {
    return JSON.parse(JSON.stringify(value ?? null), (key, item) => {
        if (typeof item !== "string") return item;
        const words = item.split(/(\s+)/).map(word => {
            if (/^https?:\/\//.test(word)) return cleanUrl(word) || "";
            return word.startsWith("/") ? maskPath(word) : word;
        });
        const text = maskSecrets(words.join("").slice(0, 16000).replace(/\s+/g, " ").trim());
        return text.replace(MODEL_NUMBER, (match, kept) => kept ?? "[number]").slice(0, 4000);
    });
}

module.exports = { maskId, maskText, maskPath, cleanUrl, cleanDestination, cleanEvent, cleanEvents, eventsForGoals, storedClickLabel, storedTarget, scrubSavedAnalysis, maskForModel };
