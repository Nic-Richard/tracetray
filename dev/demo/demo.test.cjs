const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { startRefusal, requestAllowed } = require("./guard.cjs");
const { USER_ID, EMAIL, SITE_KEY } = require("./identity.cjs");

const ROOT = path.join(__dirname, "..", "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const LOCAL = { MONGODB_URI: "mongodb://mongo:27017/tracetray_demo" };

test("the demo starts only against its own local database", () => {
    assert.equal(startRefusal(LOCAL), null);
    for (const env of [
        {},
        { ...LOCAL, NODE_ENV: "production" },
        { MONGODB_URI: "mongodb://127.0.0.1:27017/sessionDB" },
        { MONGODB_URI: "mongodb://10.0.0.9:27017/tracetray_demo" },
        { MONGODB_URI: "mongodb+srv://cluster.example/tracetray_demo" },
        { MONGODB_URI: "mongodb://localhost,db.example:27017/tracetray_demo" },
        { ...LOCAL, STRIPE_SECRET_KEY: "sk_live_x" },
        { ...LOCAL, CLERK_PUBLISHABLE_KEY: "pk_live_x" }
    ]) assert.ok(startRefusal(env), JSON.stringify(env));
});

test("every entry point refuses production before doing anything", () => {
    for (const file of ["server.cjs", "seed.cjs", "isolate.cjs"]) {
        const run = spawnSync(process.execPath, [path.join(__dirname, file)], { env: { PATH: process.env.PATH, ...LOCAL, NODE_ENV: "production" }, encoding: "utf8", timeout: 10000 });
        assert.equal(run.status, 1, file);
        assert.match(run.stderr, /won't start: this is a production environment/, file);
    }
});

test("only this machine's browser, on the demo's own address, is answered", () => {
    const ask = (headers, url = "/api/pages", method = "GET") => requestAllowed({ method, url, headers });
    const host = "localhost:5173";
    assert.ok(ask({ host }));
    assert.ok(ask({ host: "127.0.0.1:5173" }));
    assert.ok(ask({ host, origin: `http://${host}`, "sec-fetch-site": "same-origin" }, "/api/ask", "POST"));
    assert.ok(ask({ host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" }, "/app/"));
    for (const bad of ["10.0.0.84:5173", "tracetray.com", "evil.example:5173", "localhost.evil.example", "evil@localhost:5173", ""]) assert.ok(!ask({ host: bad }), bad);
    assert.ok(!ask({ host, origin: "https://evil.example" }, "/api/account", "POST"));
    assert.ok(!ask({ host, origin: "http://localhost:3000" }, "/api/account", "POST"));
    assert.ok(!ask({ host, origin: "null" }));
    assert.ok(!ask({ host, "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" }));
    assert.ok(!ask({ host, "sec-fetch-site": "same-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" }, "/api/export/daily"));
});

function packagedPaths() {
    const archive = read(".github/workflows/deploy-api.yml").match(/git archive --format=tar HEAD ([^>\n]+)>/);
    const tarball = read("scripts/deploy.sh").match(/-czf - ([^\\\n]+)/);
    const copies = [...read("docker/Dockerfile").matchAll(/^COPY (?!--from)(.+)$/gm)].flatMap(line => line[1].trim().split(/\s+/).slice(0, -1));
    assert.ok(archive && tarball && copies.length, "a packaging step moved; update this test");
    return { "GitHub deploy": archive[1].trim().split(/\s+/), "deploy.sh": tarball[1].trim().split(/\s+/), "Docker image": copies };
}

test("no production package includes the demo", () => {
    for (const [name, paths] of Object.entries(packagedPaths())) {
        for (const item of paths) {
            const relative = path.relative(path.join(ROOT, item), __dirname);
            assert.ok(relative.startsWith("..") && !item.includes("*") && !item.includes("$"), `${name} ships ${item}`);
        }
    }
});

test("nothing that ships knows the demo's identity", () => {
    const built = path.join(ROOT, "server", "public", "app", "index.html");
    if (process.env.DEMO_REQUIRE_BUILD) assert.ok(fs.existsSync(built), "build the dashboard first");
    const shipped = new Set([...Object.values(packagedPaths()).flat(), "web/src", "packages/shared/src", "server/public"]);
    const marks = [USER_ID, EMAIL, SITE_KEY, "dev/demo", "tracetray-demo-local-only", "Signed in as the local demo store"];
    const scan = file => {
        const info = fs.lstatSync(file);
        if (["node_modules", "__pycache__"].includes(path.basename(file)) || path.basename(file).startsWith(".env")) return;
        assert.ok(!info.isSymbolicLink(), `${file} is a link, so this test can't vouch for it`);
        if (info.isDirectory()) return fs.readdirSync(file).forEach(name => scan(path.join(file, name)));
        if (!/\.(?:[cm]?js|tsx?|html|css|json|py|sh|map|ya?ml)$/.test(file)) return;
        const text = fs.readFileSync(file, "utf8");
        for (const mark of marks) assert.ok(!text.includes(mark), `${file} contains ${mark}`);
    };
    shipped.delete("package.json");
    for (const item of shipped) if (fs.existsSync(path.join(ROOT, item))) scan(path.join(ROOT, item));
});

test("the stand-in covers everything the dashboard takes from Clerk", () => {
    const stub = read("dev/demo/clerk.tsx");
    const used = new Set();
    const scan = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) { scan(file); continue; }
            for (const match of fs.readFileSync(file, "utf8").matchAll(/import \{([^}]+)\} from "@clerk\/clerk-react"/g)) match[1].split(",").forEach(name => used.add(name.trim()));
        }
    };
    scan(path.join(ROOT, "web", "src"));
    for (const name of used) assert.match(stub, new RegExp(`export (?:const|function) ${name}\\b`), name);
});

test("the demo's compose file publishes to this machine only and reads no env file", () => {
    const compose = read("dev/demo/compose.yml").replace(/#.*$/gm, "");
    const ports = [...compose.matchAll(/^\s+- '([^']*:\d+)'$/gm)].map(match => match[1]);
    assert.deepEqual(ports, ["127.0.0.1:5173:5173"]);
    assert.doesNotMatch(compose, /env_file|\.env|\$\{|_live_/);
});

test("the dev stack publishes to this machine unless told otherwise", () => {
    const ports = [...read("docker-compose.yml").matchAll(/^\s+- '([^']*:\d+)'$/gm)].map(match => match[1]);
    assert.equal(ports.length, 3);
    for (const port of ports) assert.match(port, /^(?:127\.0\.0\.1|\$\{TRACETRAY_BIND:-127\.0\.0\.1\}):/);
});
