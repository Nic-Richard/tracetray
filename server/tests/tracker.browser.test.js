// Runs only where TRACKER_TEST_BROWSER names a Chromium.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { cleanEvents, cleanUrl } = require("../src/lib/privacy");

const executablePath = process.env.TRACKER_TEST_BROWSER;
const trackerFile = process.env.TRACKER_TEST_FILE || path.join(__dirname, "..", "..", "client", "tracker.js");
const secret = id => `FAKESECRET${id}`;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const FIELDS = [
    ...["text", "password", "email", "search", "tel", "url"].map(type => `<input @ type="${type}">`),
    "<textarea @></textarea>",
    '<div @ contenteditable="true"></div>',
    '<div @ contenteditable="plaintext-only"></div>',
    '<label>Note <textarea @></textarea></label>',
    '<label>Rich <span @ contenteditable="true"></span></label>',
    '<input @ role="button">',
    '<input @ role="combobox">',
    '<div role="button"><span @ contenteditable="true"></span> wrapper</div>',
    '<button type="button"><span @ contenteditable="true"></span>in a button</button>',
    '<a href="#x"><span @ contenteditable="true"></span>in a link</a>',
    '<input @ name="id" form="clobber">'
].map((html, i) => html.replace("@", `id="f${i}"`));

const SHOWN = [
    id => `<div contenteditable="true"><button id="${id}" type="button">${secret(id)}</button></div>`,
    id => `<div contenteditable="true"><input id="${id}" type="button" value="${secret(id)}"></div>`,
    id => `<div contenteditable="true"><span id="${id}" contenteditable="false" role="button">${secret(id)}</span></div>`,
    id => `<div contenteditable="true"><button id="${id}" type="button" onclick="this.remove()">${secret(id)}</button></div>`,
    id => `<button id="${id}" type="button" role="combobox">${secret(id)}</button>`,
    id => `<div role="listbox"><button id="${id}" type="button">${secret(id)}</button></div>`,
    id => `<label id="${id}"><input type="radio"> ${secret(id)}</label>`,
    id => `<p id="${id}">Signed in as ${secret(id)}</p>`,
    id => `<div id="${id}" class="${secret(id)}">plain</div>`,
    id => `<button id="${id}" type="button" value="${secret(id)}"><svg width="30" height="20"></svg></button>`,
    id => `<button id="${id}" type="button">Email ${secret(id)}@example.test</button>`,
    id => `<a id="${id}" href="/reset/${secret(id)}" onclick="return false">Reset</a>`,
    id => `<select id="${id}"><option>${secret(id)}</option></select>`,
    id => `<div contenteditable="true"><a id="${id}" href="/${secret(id)}" onclick="return false">x</a></div>`,
    id => `<div contenteditable="true"><a id="${id}" href="https://${secret(id).toLowerCase()}.example/" onclick="return false">x</a></div>`,
    id => `<div contenteditable="true"><h2 data-press="${id}" id="${secret(id)}">x</h2></div>`,
    id => `<div data-press="${id}" role="option" id="option-${secret(id)}">x</div>`,
    id => `<div role="searchbox combobox"><button id="${id}" type="button">${secret(id)}</button></div>`,
    id => `<div role="TEXTBOX"><button id="${id}" type="button">${secret(id)}</button></div>`,
    id => `<div contenteditable="true"><button id="${id}" type="button" onclick="this.parentNode.removeAttribute('contenteditable')">${secret(id)}</button></div>`,
    id => `<div role="textbox"><button id="${id}" type="button" onpointerdown="this.parentNode.removeAttribute('role')">${secret(id)}</button></div>`,
    id => `<button id="${id}" type="button">Email ${secret(id)}.o'brien@mail.example</button>`,
    id => `<button id="${id}" type="button">Email ${secret(id)}.zoë@mail.example</button>`,
    id => `<button id="${id}" type="button">${secret(id)}@<br>mail.example</button>`,
    id => `<div id="${id}" role="button"><span role="spinbutton">${secret(id)}</span></div>`,
    id => `<div id="${id}" role="button"><span style="-webkit-user-modify:read-write">${secret(id)}</span></div>`,
    id => `<div style="-webkit-user-modify:read-write"><button id="${id}" type="button">${secret(id)}</button></div>`,
    id => `<button id="${id}" type="button">${Array(9).fill(`${secret(id)}.somebody@dept.corporation.example`).join(", ")}</button>`
].map((html, i) => html(`s${i}`));

const KEPT = { b0: "Add to cart", b1: "See pricing", b2: "Subscribe now", b3: "Start free trial", b4: "Send it", b5: "Menu", b6: "Buy with hidden field", b7: "Pick this plan", b8: "Open docs", b9: "Stops bubbling" };
const ODD = { o0: null, o1: null, o2: null, o3: null };
const BUTTONS = `<button id="b0" type="button">Add to cart</button>
<a id="b1" href="/pricing" onclick="return false">See pricing</a>
<input id="b2" type="button" value="Subscribe now">
<button type="button"><span id="b3">Start free trial</span></button>
<form id="clobber" onsubmit="return false"><button id="b4" type="submit">Send it</button></form>
<button id="b5" type="button" aria-label="Menu">&nbsp;</button>
<button id="b6" type="button">Buy with hidden field<input type="hidden" value="x"></button>
<a id="b7a" href="/plans" onclick="return false"><span id="b7">Pick this plan</span><input type="checkbox"></a>
<a href="/docs" onclick="return false"><span id="b8" role="link">Open docs</span></a>
<button id="b9" type="button" onclick="event.stopPropagation()">Stops bubbling</button>
<button id="o0" type="button" aria-label=" "><br></button>
<input id="o1" type="button" value=" ">
<button id="o2" type="button" onclick="this.remove()"> &nbsp; </button>
<form id="odd" style="min-height:40px;padding-top:20px"><input name="matches"><input name="getAttribute"><input name="closest"><input name="tagName"><button id="o3" type="button">&nbsp;</button></form>`;

for (const phone of [false, true]) {
    test(`nothing typed reaches what's stored, ${phone ? "on a phone" : "on desktop"}`, { skip: !executablePath && "set TRACKER_TEST_BROWSER to run", timeout: 90000 }, async () => {
        const puppeteer = require("puppeteer-core");
        const batches = [];
        const server = http.createServer((req, res) => {
            if (req.url === "/collect") {
                let body = "";
                req.on("data", chunk => { body += chunk; });
                return req.on("end", () => { batches.push(JSON.parse(body)); res.end(); });
            }
            if (req.url === "/tracker.js") {
                res.setHeader("Content-Type", "application/javascript");
                return res.end(fs.readFileSync(trackerFile));
            }
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(`<!doctype html><style>div,p,label,[contenteditable]{min-width:90px;min-height:24px}span[contenteditable]{display:inline-block}</style>${BUTTONS}${FIELDS.join("\n")}${SHOWN.join("\n")}
<script>window.TraceTray = { endpoint: location.origin + "/collect", key: "tt_test" };</script><script src="/tracker.js"></script>`);
        });
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
        let browser;
        try {
            browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
            const page = await browser.newPage();
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width: phone ? 390 : 1100, height: 800, isMobile: phone, hasTouch: phone });
            await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
            await page.goto(`http://127.0.0.1:${server.address().port}/invite/${secret("path9")}`, { waitUntil: "load" });
            const press = async id => {
                const element = await page.$(`#${id}`) || await page.$(`[data-press="${id}"]`);
                await element.evaluate(node => node.scrollIntoView({ block: "center" }));
                if (phone) await element.tap(); else await element.click();
            };
            for (const id of [...Object.keys(KEPT), ...Object.keys(ODD)]) await press(id);
            await page.evaluate(() => {
                document.dispatchEvent(new MouseEvent("click", { bubbles: true }));
                document.getElementById("odd").dispatchEvent(new MouseEvent("click", { bubbles: true }));
            });
            for (let i = 0; i < FIELDS.length; i++) {
                await page.focus(`#f${i}`);
                await page.keyboard.type(secret(`f${i}`));
                await press(`f${i}`);
            }
            for (let i = 0; i < SHOWN.length; i++) await press(`s${i}`);
            for (const token of ["4f3c2b1a0e9d8c7b6a5f4e3d2c1b0a91", "4f3c2b1a0e9d8c7b6a5f4e3d2c1b0a92", "4f3c2b1a0e9d8c7b6a5f4e3d2c1b0a93"]) {
                await page.evaluate(next => history.pushState({}, "", `/d/${next}`), token);
            }
            await page.evaluate(() => window.sendTestSession());
            for (let i = 0; i < 50 && batches.filter(batch => batch.end_time).length < 4; i++) await wait(100);

            const events = batches.flatMap(batch => batch.events);
            assert.ok(events.filter(event => event.type === "click" || event.type === "tap").length >= 20, "the clicks were recorded");
            assert.deepEqual(errors, [], "the tracker threw");
            assert.doesNotMatch(JSON.stringify(batches), /FAKESECRET/i, "left the browser");
            const stored = JSON.stringify({ pages: batches.map(batch => cleanUrl(batch.page)), events: cleanEvents(events) });
            assert.doesNotMatch(stored, /FAKESECRET/i, "would be stored");
            assert.equal(new Set(batches.map(batch => batch.session_id)).size, 4, "masked-alike pages merged");
            const docs = events.find(event => event.target?.text === "Open docs");
            assert.equal(docs?.target.href, "/docs", "a link keeps where it goes");
            for (const label of Object.values(KEPT)) assert.ok(stored.includes(`"${label}"`), `kept ${label}`);
            assert.ok(events.some(event => event.type === "form_submit" && event.form.id === "clobber"), "a field named id doesn't replace the form's ID");
        } finally {
            await browser?.close();
            server.close();
        }
    });
}

test("a retried batch doesn't send the page's query as its referrer", { skip: !executablePath && "set TRACKER_TEST_BROWSER to run", timeout: 30000 }, async () => {
    const puppeteer = require("puppeteer-core");
    const referrers = [];
    const server = http.createServer((req, res) => {
        if (req.url === "/collect") {
            referrers.push(req.headers.referer || "");
            return res.end();
        }
        if (req.url === "/tracker.js") return res.end(fs.readFileSync(trackerFile));
        res.setHeader("Content-Type", "text/html");
        res.end(`<meta name="referrer" content="unsafe-url"><script>window.TraceTray = { endpoint: location.origin + "/collect", key: "tt_test" };
const send = window.fetch; window.fetch = (url, options) => (options.keepalive ? Promise.reject(new TypeError("refused")) : send(url, options));</script><script src="/tracker.js"></script>`);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let browser;
    try {
        browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
        const page = await browser.newPage();
        await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
        await page.goto(`http://127.0.0.1:${server.address().port}/p?q=${secret("query")}`, { waitUntil: "load" });
        await page.evaluate(() => window.sendTestSession());
        for (let i = 0; i < 50 && !referrers.length; i++) await wait(100);
        assert.ok(referrers.length, "the batch was retried");
        assert.doesNotMatch(referrers.join(), /FAKESECRET/);
    } finally {
        await browser?.close();
        server.close();
    }
});

test("the tracker is plain ASCII, as it runs under whatever encoding the customer's page has", () => {
    assert.ok(fs.readFileSync(trackerFile).every(byte => byte < 128));
});

async function trackedPage(run) {
    const puppeteer = require("puppeteer-core");
    const batches = [];
    const server = http.createServer((req, res) => {
        if (req.url === "/collect") {
            let body = "";
            req.on("data", chunk => { body += chunk; });
            return req.on("end", () => { batches.push(JSON.parse(body)); res.end(); });
        }
        if (req.url === "/tracker.js") return res.end(fs.readFileSync(trackerFile));
        res.setHeader("Content-Type", "text/html");
        res.end(`<script>window.TraceTray = { endpoint: location.origin + "/collect", key: "tt_test" };</script><script src="/tracker.js"></script><button style="position:fixed;top:300px;left:300px">Buy</button>`);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let browser;
    try {
        browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
        const page = await browser.newPage();
        await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
        await page.setViewport({ width: 1100, height: 800 });
        await page.goto(`http://127.0.0.1:${server.address().port}/a`, { waitUntil: "load" });
        await run(page, batches, type => batches.flatMap(batch => batch.events).filter(event => event.type === type));
    } finally {
        await browser?.close();
        server.close();
    }
}

test("arriving on a page isn't counted as a cursor pause", { skip: !executablePath && "set TRACKER_TEST_BROWSER to run", timeout: 30000 }, async () => {
    await trackedPage(async (page, batches, events) => {
        await wait(700);
        await page.mouse.move(100, 100);
        await page.mouse.move(160, 160);
        await wait(700);
        await page.mouse.move(220, 220);
        for (let i = 0; i < 80 && !events("cursor_pause").length; i++) await wait(100);
        await wait(3500);
        assert.equal(events("cursor_pause").length, 1);
    });
});

test("a route change while the tab is hidden still sends what happened since", { skip: !executablePath && "set TRACKER_TEST_BROWSER to run", timeout: 30000 }, async () => {
    await trackedPage(async (page, batches, events) => {
        await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
            document.dispatchEvent(new Event("visibilitychange"));
            document.querySelector("button").click();
            history.pushState({}, "", "/b");
        });
        for (let i = 0; i < 50 && !events("click").length; i++) await wait(100);
        assert.equal(events("click").length, 1);
    });
});
