// Collects desktop cursor activity and mobile touch and scroll activity.
// Wrapped so its names never clash with the host page; window.sessionData and window.sendTestSession are
// the only things it exposes.
(function () {
// A second copy of the script on the same page would record every event twice.
if (window.__traceTrayLoaded) return;
window.__traceTrayLoaded = true;
// Browsers driven by automation (test scripts, scrapers, headless tools) aren't visitors.
if (navigator.webdriver) return;
// Site owners opt their own browser out by opening the site once with ?tt_ignore=1 (?tt_ignore=0 undoes it).
// This flag is the only thing the tracker ever stores, and only in browsers that asked for it.
try {
    const ignore = new URLSearchParams(window.location.search).get("tt_ignore");
    if (ignore === "1") localStorage.setItem("tt_ignore", "1");
    if (ignore === "0") localStorage.removeItem("tt_ignore");
    // Opened by the dashboard's toggle: confirm what was saved and close.
    if ((ignore === "1" || ignore === "0") && window.opener) {
        window.opener.postMessage({ traceTrayIgnore: localStorage.getItem("tt_ignore") === "1" }, "*");
        window.close();
        return;
    }
    if (localStorage.getItem("tt_ignore") === "1") return;
} catch(e) {}

function generateId() {
    if (crypto && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return "xxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(c) {
        const r = Math.random() * 16 | 0;
        const v = c === "x" ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

// Uses explicit tracker config when provided, otherwise infers the collection endpoint.
function resolveConfig() {
    const cfg      = window.TraceTray || {};
    let   endpoint = cfg.endpoint || null;

    if (!endpoint) {
        const scripts = document.querySelectorAll("script[src]");
        for (const s of scripts) {
            if (s.src && s.src.includes("tracker.js")) {
                try { endpoint = new URL("/collect", s.src).href; break; } catch(e) {}
            }
        }
    }

    return {
        endpoint: endpoint || "https://tracetray.com/collect",
        siteKey:  cfg.key  || null
    };
}

const { endpoint: COLLECT_URL, siteKey: SITE_KEY } = resolveConfig();

// TraceTray stores nothing on the visitor's device; the server works out a daily visitor ID instead.
// Older versions kept an ID in localStorage, so it's removed for visitors who still have one.
try {
    localStorage.removeItem("tt_vid");
    localStorage.removeItem("tt_vid_last_active");
} catch(e) {}
let sessionId    = generateId();
let sessionStart = Date.now();
let hiddenMs = 0;
let hiddenSince = document.visibilityState === "hidden" ? sessionStart : null;

// Avoid classifying touch-capable laptops as mobile when the primary pointer is a mouse.
const IS_MOBILE = ('ontouchstart' in window) && window.matchMedia('(pointer: coarse)').matches;
const DEVICE_TYPE = IS_MOBILE ? "mobile" : "desktop";

// A first pass before sending. The server masks again with fuller rules (server/src/lib/privacy.js).
const EMAIL = /[^\s@<>()[\]",;:\/\\=?#&]{1,64}(?:@\s?|%40)(?!\d{1,2}x?(?:\.[\w-]{1,20}){0,4}\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js)\b)(?:[^\s@<>()[\]"',;:\/\\=?#&.!%]{1,63}\.){1,8}(?!(?:png|jpe?g|gif|svg|webp|avif|ico|css|js)\b)(?:xn--[a-z0-9]{2,20}|[a-z\u00a1-\uffff]{2,24})/gi;
const JWT = /eyJ(?:[\w-]{8,1000}\.[\w-]{8,1000}(?:\.[\w-]*)?|(?:hbGciOi|0eXAiOi)[\w.-]*)/g;
const TOKEN = /\b(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z\d]{32,}/g;
const LONG_NUMBER = /\d(?:[ .-]?\d){11,}/g;
const SECRET_PATH = /(\/(?:reset|reset-password|password-reset|magic-link|verify|confirm|activate|invite|token|unsubscribe)\/)(?=[A-Za-z]*\d)(?=\w*[A-Z]|(?:[a-z]*\d){3})[A-Za-z\d]{4,}(?=\/|$)/g;

function mask(value) {
    return value ? value.replace(EMAIL, "[email]").replace(JWT, "[token]").replace(TOKEN, "[token]") : null;
}

function maskPath(path) {
    return path.replace(SECRET_PATH, "$1:token").replace(/[^/]+/g, part => {
        let plain = part;
        try { plain = decodeURIComponent(part); } catch(e) {}
        const masked = mask(plain);
        return masked === plain ? part : masked.includes("[email]") ? ":email" : ":token";
    });
}

// Only what's sent is masked. Route changes compare the real address, so pages that mask alike stay separate visits.
function maskPage(url) {
    return url && url.replace(/^(\w+:\/\/[^/]+)(.*)$/, (all, origin, path) => origin + maskPath(path));
}

// Ignore query strings and ordinary anchor hashes when grouping pages.
function normalisePage(url) {
    try {
        const u = new URL(url);
        const routeHash = /^#!?\//.test(u.hash) ? u.hash.split("?")[0] : "";
        return u.origin + u.pathname + routeHash;
    } catch(e) {
        return null;
    }
}

// The link or button a click belongs to, so a click on an icon inside a button still names the button.
// Links keep only their path on this site, the domain elsewhere, or the scheme (mailto:, tel:), never a query.
const ACTIONABLE = "a[href], button, [role='button'], input[type='submit'], input[type='button'], input[type='reset'], summary, label";
const EDITOR = "[contenteditable]:not([contenteditable='false' i]), [role~='textbox' i], [role~='searchbox' i], [role~='combobox' i], [role~='listbox' i]";
const FIELD = EDITOR + ", input:not([type='submit' i]):not([type='button' i]):not([type='reset' i]), textarea, select, option, [role~='option' i], [role~='spinbutton' i]";

// Element's own methods, because a form's fields can replace the form's.
const proto = Element.prototype;
const attr = (el, name) => proto.getAttribute.call(el, name);
const closest = (el, selector) => proto.closest.call(el, selector);
const getTag = Object.getOwnPropertyDescriptor(proto, "tagName").get;
const tagOf = el => getTag.call(el);

// Editing switched on by CSS, which no selector or isContentEditable finds.
function editableByStyle(el) {
    return /^read-write/.test(getComputedStyle(el).webkitUserModify);
}

function inField(event) {
    const el = event.target;
    if (!(el instanceof Element)) return false;
    if (el.isContentEditable === true || editableByStyle(el) || closest(el, FIELD)) return true;
    const path = event.composedPath ? event.composedPath() : [];
    return path.some(node => node instanceof Element && proto.matches.call(node, FIELD));
}

// Decided when the press starts as well, before the site's handlers can take the editor away.
let pressedInField = false;
document.addEventListener("pointerdown", (e) => { pressedInField = inField(e); }, true);

function isPrivate(event) {
    const result = pressedInField || inField(event);
    pressedInField = false;
    return result;
}

const MAX_LABEL_PARTS = 300;

function holdsField(el) {
    if (proto.querySelector.call(el, EDITOR + ", textarea, select, [role~='spinbutton' i]")) return true;
    const parts = proto.querySelectorAll.call(el, "*");
    return parts.length > MAX_LABEL_PARTS || Array.prototype.some.call(parts, editableByStyle);
}

function actionTarget(el, hidden) {
    const found = closest(el, ACTIONABLE) || closest(el, "[role~='link' i]");
    if (!found) return null;
    const tag = tagOf(found);
    if (hidden) return { tag: tag, id: null, text: null, href: null };
    let href = null, label = "";
    if (tag === "A") {
        try {
            const u = new URL(found.href, window.location.href);
            if (!/^https?:$/.test(u.protocol)) href = u.protocol;
            else href = u.origin === window.location.origin ? maskPath(u.pathname) : u.hostname;
        } catch(e) {}
    }
    if (tag !== "LABEL" && !holdsField(found)) {
        // An input's value attribute is the caption the page gave it; its value property is never read.
        const shown = tag === "INPUT" ? attr(found, "value") : found.innerText;
        label = (typeof shown === "string" && shown.trim()) || (attr(found, "aria-label") || "").trim();
    }
    const text = label ? mask(label.slice(0, 2000).replace(/\s+/g, " ")).replace(LONG_NUMBER, "[number]").slice(0, 80) : null;
    return { tag: tag, id: mask(attr(found, "id")), text: text, href: href };
}

const sessionData = {
    session_id:  sessionId,
    device_type: DEVICE_TYPE,
    page:        maskPage(normalisePage(window.location.href)),
    referrer:    document.referrer ? maskPage(normalisePage(document.referrer)) : null,
    start_time:  sessionStart,
    end_time:    null,
    events:      []
};

let unsentEvents = [];
let unsentSize = 0;
let batchNumber = 0;
// A closing page has 64 KB for everything still on the way, so data doesn't wait to pile up.
const SEND_AT = 12000;
let currentAddress = normalisePage(window.location.href);

function resetSession(page, referrer) {
    sessionId = generateId();
    sessionStart = Date.now();
    hiddenMs = 0;
    hiddenSince = document.visibilityState === "hidden" ? sessionStart : null;
    sessionData.session_id = sessionId;
    sessionData.page = maskPage(page);
    sessionData.referrer = maskPage(referrer);
    sessionData.start_time = sessionStart;
    sessionData.end_time = null;
    sessionData.events = [];
    unsentEvents = [];
    batchNumber = 0;
    sessionExported = false;
    clearTimeout(scrollTimer);
    scrollTimer = null;
    scroller = null;
    lastScrollY = scrollTop();
    lastScrollTime = 0;
    if (hiddenSince !== null) logEvent("hidden");
    resetMobileAttention();
}

function logEvent(type, data) {
    const event = {
        type: type,
        timestamp: Date.now(),
        ...data
    };
    sessionData.events.push(event);
    unsentEvents.push(event);
    unsentSize += JSON.stringify(event).length;
    if (unsentSize > SEND_AT) sendBatch(false);
}

function sendBatch(isFinal = false) {
    unsentSize = 0;
    if (unsentEvents.length === 0 && !isFinal) return;

    if (!SITE_KEY) {
        unsentEvents = [];
        return;
    }

    const now = Date.now();
    const visibleMs = now - sessionData.start_time - hiddenMs - (hiddenSince === null ? 0 : now - hiddenSince);

    const payload = {
        session_id:  sessionData.session_id,
        device_type: sessionData.device_type,
        key:         SITE_KEY,
        page:        sessionData.page,
        referrer:    sessionData.referrer,
        start_time:  sessionData.start_time,
        end_time: isFinal ? now : undefined,
        visible_ms: visibleMs,
        sent_at: now,
        // Include the summary only in the final batch.
        summary: isFinal ? {
            duration_ms:    visibleMs,
            total_events:   sessionData.events.length,
            mouse_moves:    sessionData.events.filter(e => e.type === "mousemove").length,
            cursor_pauses:  sessionData.events.filter(e => e.type === "cursor_pause").length,
            clicks:         sessionData.events.filter(e => e.type === "click").length,
            scrolls:        sessionData.events.filter(e => e.type === "scroll").length,
            taps:           sessionData.events.filter(e => e.type === "tap").length,
            scroll_pauses:  sessionData.events.filter(e => e.type === "scroll_pause").length,
            attention_pauses: sessionData.events.filter(e => e.type === "attention_pause").length
        } : undefined,
        events: unsentEvents
    };

    post({ ...payload, batch: ++batchNumber });
    unsentEvents = [];
}

const MAX_WAITING = 40, RETRY_FIRST = 3000, RETRY_MAX = 300000;
let waiting = [], retryDelay = 0, retryAt = 0;

function post(batch) {
    // fetch with keepalive instead of sendBeacon: EasyPrivacy blocks every third-party ping
    // (*$ping,third-party), and beacons are pings. text/plain and omitted credentials keep it a
    // simple cross-origin request with no preflight.
    const request = {
        method: "POST",
        body: JSON.stringify(batch),
        keepalive: true,
        credentials: "omit",
        referrerPolicy: "origin",
        headers: { "Content-Type": "text/plain;charset=UTF-8" }
    };
    const keep = () => {
        waiting.push(batch);
        waiting.sort((a, b) => a.sent_at - b.sent_at);
        if (waiting.length > MAX_WAITING) waiting.shift();
        if (Date.now() < retryAt) return;
        retryDelay = Math.min(RETRY_MAX, Math.max(RETRY_FIRST, retryDelay * 2));
        // Jittered, so every open tab doesn't come back at once after a restart.
        retryAt = Date.now() + retryDelay * (0.5 + Math.random() / 2);
    };
    // Retried with fetch, as a beacon would send the page's full address on sites with an unsafe-url policy.
    fetch(COLLECT_URL, request)
        .catch(() => fetch(COLLECT_URL, { ...request, keepalive: false }))
        .then(response => {
            if (response.status >= 500 || response.status === 429) return keep();
            if (!retryDelay) return;
            retryDelay = retryAt = 0;
            resend();
        }, keep);
}

function resend() {
    if (!waiting.length || navigator.onLine === false || Date.now() < retryAt) return;
    // While sends are failing, only one is tried at a time.
    const again = waiting.splice(0, retryDelay ? 1 : waiting.length);
    again.forEach(batch => {
        const overtaken = batch.session_id === sessionId && (batch.batch < batchNumber || !sessionExported);
        post({ ...batch, sent_at: Date.now(), end_time: overtaken ? undefined : batch.end_time, summary: overtaken ? undefined : batch.summary });
    });
}

setInterval(() => { resend(); sendBatch(false); }, 3000);
window.addEventListener("online", () => { retryAt = 0; resend(); });

let scroller = null;

function isMainPanel(el) {
    return el instanceof Element && el !== document.body && el !== document.documentElement
        && el.scrollHeight > el.clientHeight + 1 && el.clientHeight >= window.innerHeight * 0.6 && el.clientWidth >= window.innerWidth * 0.5
        && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY);
}

function documentScrolls() {
    return document.documentElement.scrollHeight > window.innerHeight + 1;
}

function findScroller() {
    scroller = null;
    if (documentScrolls()) return;
    let el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    while (el && !isMainPanel(el)) el = el.parentElement;
    scroller = el;
}

function scrollTop() {
    return scroller ? scroller.scrollTop : window.scrollY;
}

function pageY(event) {
    return event.pageY + (scroller ? scroller.scrollTop : 0);
}

function getPageMetrics() {
    const doc = document.documentElement;
    const viewportHeight = window.innerHeight;
    const pageHeight = scroller
        ? scroller.scrollHeight + viewportHeight - scroller.clientHeight
        : Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0, viewportHeight);
    const scrollY = scrollTop();

    return {
        scroll_depth: Math.min(1, (scrollY + viewportHeight) / pageHeight),
        viewport_midpoint: scrollY + viewportHeight / 2,
        page_height: pageHeight,
        viewport_height: viewportHeight
    };
}

// Measured once the height stops changing: until then a page that renders late reads as fully scrolled.
const SETTLE_MS = 500, SETTLE_CHECKS = 10, SETTLE_SAME = 3;
let settleTimer = null, loadLogged = false;

function logPageLoad(measured) {
    clearTimeout(settleTimer);
    loadLogged = true;
    logEvent("page_load", { ...getPageMetrics(), measured: measured });
}

function awaitPageLoad() {
    clearTimeout(settleTimer);
    loadLogged = false;
    let height = 0, same = 0, checks = 0;
    const check = () => {
        findScroller();
        const metrics = getPageMetrics();
        same = metrics.page_height === height ? same + 1 : 0;
        height = metrics.page_height;
        const enough = same >= SETTLE_SAME && height > metrics.viewport_height + 1;
        if (enough || ++checks >= SETTLE_CHECKS) return logPageLoad(true);
        settleTimer = setTimeout(check, SETTLE_MS);
    };
    check();
}
if (document.readyState === "complete") awaitPageLoad();
else window.addEventListener("load", awaitPageLoad, { once: true });

const STARTUP_MS = 2000;

function handleRouteChange(replaced) {
    const nextPage = normalisePage(window.location.href);
    if (nextPage === currentAddress) return;

    const previousPage = currentAddress;
    currentAddress = nextPage;
    if (replaced === true && batchNumber === 0 && Date.now() - sessionStart < STARTUP_MS
        && !sessionData.events.some(e => e.type === "click" || e.type === "tap" || e.type === "form_submit" || e.type === "scroll")) {
        sessionData.page = maskPage(nextPage);
        return;
    }
    // A hidden tab has already sent its final batch, so anything logged since needs one of its own.
    if (sessionExported && unsentEvents.length) sendBatch(true);
    else exportSession();
    resetSession(nextPage, previousPage);
    awaitPageLoad();
}

for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function() {
        const result = original.apply(this, arguments);
        handleRouteChange(method === "replaceState");
        return result;
    };
}

window.addEventListener("popstate", () => handleRouteChange(false));
window.addEventListener("hashchange", () => {
    if (/^#!?\//.test(window.location.hash)) handleRouteChange();
});

// Skip synthetic mouse events on touch-first devices.
if (!IS_MOBILE) {
    let lastMoveTime = Date.now();
    let lastMoveLogged = 0;
    let lastX = null;
    let lastY = null;
    let pauseJustLogged = false;
    let hasMoved = false;
    let labelled = null;

    const MOVE_SAMPLE_RATE = 50;  // ms - how often to log a move event
    const PAUSE_THRESHOLD = 300;  // ms - how long the cursor needs to sit still to count as a pause
    const MIN_MOVE_DIST = 5;      // px - ignore tiny jitter below this distance

    document.addEventListener("mousemove", (e) => {
        const now = Date.now();
        const pauseDuration = now - lastMoveTime;
        lastMoveTime = now;

        // Before the first position there's nowhere the cursor was resting.
        if (pauseDuration > PAUSE_THRESHOLD && lastX !== null) {
            logEvent("cursor_pause", {
                duration: pauseDuration,
                x: e.clientX,
                y: e.clientY,
                py: pageY(e)
            });
            pauseJustLogged = true;
        }

        if (now - lastMoveLogged < MOVE_SAMPLE_RATE) return;

        if (lastX !== null) {
            const dx = e.clientX - lastX;
            const dy = e.clientY - lastY;
            if (Math.sqrt(dx * dx + dy * dy) < MIN_MOVE_DIST) return;
        }

        if (pauseJustLogged) {
            pauseJustLogged = false;
            lastX = e.clientX;
            lastY = e.clientY;
            lastMoveLogged = now;
            return;
        }

        logEvent("mousemove", {
            x: e.clientX,
            y: e.clientY,
            py: pageY(e),
            delta_t: lastMoveLogged ? now - lastMoveLogged : pauseDuration
        });

        lastX = e.clientX;
        lastY = e.clientY;
        lastMoveLogged = now;
        hasMoved = true;
    });

    // Capture, so a click is recorded before the site's handlers change the page, the route or what was clicked.
    document.addEventListener("click", (e) => {
        const target = e.target;
        const hidden = isPrivate(e);
        if (!(target instanceof Element) || tagOf(target) === "BODY") return;
        // A label's click is followed by the browser's own click on its control.
        if (target === labelled) { labelled = null; return; }
        const label = closest(target, "label");
        if (label && label.control && label.control !== target) {
            labelled = label.control;
            setTimeout(() => { labelled = null; }, 0);
        }

        logEvent("click", {
            x: e.clientX,
            y: e.clientY,
            py: pageY(e),
            still: hasMoved && e.detail > 0 ? Date.now() - lastMoveTime : undefined,
            field: hidden || undefined,
            tag: tagOf(target),
            id: hidden ? null : mask(attr(target, "id")),
            target: actionTarget(target, hidden)
        });
    }, true);
}

let lastScrollY = scrollTop();
let lastScrollTime = 0;
let scrollTimer = null;
const SCROLL_SAMPLE_RATE = 100;
const ATTENTION_PAUSE_THRESHOLD = 300;
const MAX_ATTENTION_PAUSE = 30000;
let attentionTimer = null;
let openAttentionPause = null;
let attentionContext = getPageMetrics();
window.addEventListener("load", () => { attentionContext = getPageMetrics(); }, { once: true });

function closeAttentionPause(endedBy) {
    clearTimeout(attentionTimer);
    attentionTimer = null;

    if (!openAttentionPause) return;

    openAttentionPause.duration = Math.min(Date.now() - openAttentionPause.timestamp, MAX_ATTENTION_PAUSE);
    openAttentionPause.ended_by = endedBy;
    unsentEvents.push(openAttentionPause);
    openAttentionPause = null;
}

function scheduleAttentionPause() {
    if (!IS_MOBILE || document.visibilityState === "hidden") return;

    clearTimeout(attentionTimer);
    attentionTimer = setTimeout(() => {
        const event = {
            type: "attention_pause",
            timestamp: Date.now() - ATTENTION_PAUSE_THRESHOLD,
            duration: ATTENTION_PAUSE_THRESHOLD,
            ...attentionContext
        };
        sessionData.events.push(event);
        openAttentionPause = event;
    }, ATTENTION_PAUSE_THRESHOLD);
}

function recordMobileInteraction(type) {
    if (!IS_MOBILE) return;
    closeAttentionPause(type);
    attentionContext = getPageMetrics();
    scheduleAttentionPause();
}

function resetMobileAttention() {
    clearTimeout(attentionTimer);
    attentionTimer = null;
    openAttentionPause = null;
    attentionContext = getPageMetrics();
    scheduleAttentionPause();
}

function logScroll() {
    clearTimeout(scrollTimer);
    scrollTimer = null;
    const top = scrollTop();
    if (top === lastScrollY) return;
    logEvent("scroll", {
        from: lastScrollY,
        to: top,
        delta: top - lastScrollY,
        ...getPageMetrics()
    });

    lastScrollY = top;
    lastScrollTime = Date.now();
}

// Capture, because a panel's scroll doesn't bubble.
document.addEventListener("scroll", (e) => {
    const onPage = e.target === document || e.target === document.documentElement || e.target === document.body;
    if (onPage) {
        if (scroller && documentScrolls()) scroller = null;
    } else {
        if (e.target !== scroller) {
            if (scroller || documentScrolls() || !isMainPanel(e.target)) return;
            scroller = e.target;
        }
    }
    recordMobileInteraction("scroll");
    const wait = lastScrollTime + SCROLL_SAMPLE_RATE - Date.now();
    if (wait <= 0) logScroll();
    else if (!scrollTimer) scrollTimer = setTimeout(logScroll, wait);
}, true);

if (IS_MOBILE) {
    let lastTap = 0;

    function recordTap(event, x, y) {
        const target = event.target;
        lastTap = Date.now();
        recordMobileInteraction("tap");
        const hidden = isPrivate(event);
        if (!(target instanceof Element) || tagOf(target) === "BODY") return;

        logEvent("tap", {
            x: x,
            y: y,
            field: hidden || undefined,
            tag: tagOf(target),
            id: hidden ? null : mask(attr(target, "id")),
            target: actionTarget(target, hidden),
            ...getPageMetrics()
        });
    }

    // Screen readers, keyboards, mice and pens click a phone without touching it.
    document.addEventListener("click", (e) => {
        if (Date.now() - lastTap > 1000) recordTap(e, e.clientX, e.clientY);
    }, true);

    let touchStart = null;

    function isTap(x, y) {
        if (!touchStart) return false;
        const dx = x - touchStart.x;
        const dy = y - touchStart.y;
        const duration = Date.now() - touchStart.time;
        touchStart = null;
        return Math.sqrt(dx * dx + dy * dy) <= 12 && duration <= 700;
    }

    if (window.PointerEvent) {
        document.addEventListener("pointerdown", (e) => {
            if (e.pointerType !== "touch") return;
            touchStart = { x: e.clientX, y: e.clientY, time: Date.now() };
        }, { passive: true });
        document.addEventListener("pointerup", (e) => {
            if (e.pointerType !== "touch" || !isTap(e.clientX, e.clientY)) return;
            recordTap(e, e.clientX, e.clientY);
        }, { passive: true });
        document.addEventListener("pointercancel", () => {
            touchStart = null;
        }, { passive: true });
    } else {
        document.addEventListener("touchstart", (e) => {
            const touch = e.touches && e.touches[0];
            if (!touch) return;
            touchStart = { x: touch.clientX, y: touch.clientY, time: Date.now() };
        }, { passive: true });
        document.addEventListener("touchend", (e) => {
            const touch = e.changedTouches && e.changedTouches[0];
            if (!touch || !isTap(touch.clientX, touch.clientY)) return;
            recordTap(e, touch.clientX, touch.clientY);
        }, { passive: true });
        document.addEventListener("touchcancel", () => {
            touchStart = null;
        }, { passive: true });
    }

    scheduleAttentionPause();
}


let sessionExported = false;
if (hiddenSince !== null) logEvent("hidden");

function exportSession() {
    if (sessionExported) return;
    closeAttentionPause("session_end");
    if (scrollTimer) logScroll();
    if (!loadLogged && document.readyState === "complete") {
        const metrics = getPageMetrics();
        logPageLoad(metrics.page_height > metrics.viewport_height + 1);
    }
    sessionExported = true;
    sendBatch(true);
}

function leave() {
    if (hiddenSince === null) logEvent("hidden");
    exportSession();
    if (hiddenSince === null) hiddenSince = Date.now();
}

function resume() {
    if (hiddenSince !== null) {
        hiddenMs += Date.now() - hiddenSince;
        logEvent("shown");
    }
    hiddenSince = null;
    sessionExported = false;
    if (IS_MOBILE) {
        attentionContext = getPageMetrics();
        scheduleAttentionPause();
    }
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") leave();
    else resume();
});
window.addEventListener("pageshow", (e) => { if (e.persisted) resume(); });

// A sent form, named by its id, name and where it posts (same rules as links). Never any field or its value.
document.addEventListener("submit", (e) => {
    const form = e.target;
    if (!(form instanceof Element) || tagOf(form) !== "FORM") return;
    const hidden = !!closest(form, EDITOR);
    let action = null;
    if (!hidden) {
        try {
            const u = new URL(attr(form, "action") || window.location.href, window.location.href);
            action = /^https?:$/.test(u.protocol) ? (u.origin === window.location.origin ? maskPath(u.pathname) : u.hostname) : u.protocol;
        } catch(err) {}
    }
    logEvent("form_submit", { form: { id: hidden ? null : mask(attr(form, "id")), name: hidden ? null : mask(attr(form, "name")), action: action } });
}, true);

window.addEventListener("pagehide", leave);

window.sendTestSession = exportSession;

window.sessionData = sessionData;
})();
