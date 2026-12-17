const { DATABASE } = require("./identity.cjs");

const LOCAL_DATABASE_HOSTS = new Set(["mongo", "localhost", "127.0.0.1"]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const LIVE_KEY = /^(?:sk|pk|rk)_live_/;

function startRefusal(env) {
    if (env.NODE_ENV === "production") return "this is a production environment";
    let database;
    try { database = new URL(env.MONGODB_URI); } catch { return "there's no demo database address"; }
    if (database.protocol !== "mongodb:" || !LOCAL_DATABASE_HOSTS.has(database.hostname)) return "the database isn't local";
    if (database.pathname !== `/${DATABASE}`) return `the database isn't ${DATABASE}`;
    if (Object.values(env).some(value => LIVE_KEY.test(value || ""))) return "a live key is present";
    return null;
}

// The published port is loopback-only; this also stops other sites in the same browser and names that resolve here.
function requestAllowed({ method, url, headers }) {
    const host = String(headers.host || "");
    let name;
    try { name = new URL(`http://${host}`).hostname; } catch { return false; }
    if (!LOCAL_HOSTS.has(name) || !/^[a-z0-9.]+(?::\d{1,5})?$/i.test(host)) return false;
    if (headers.origin && headers.origin !== `http://${host}`) return false;
    const from = headers["sec-fetch-site"];
    if (!from || from === "same-origin" || from === "none") return true;
    return method === "GET" && headers["sec-fetch-mode"] === "navigate" && headers["sec-fetch-dest"] === "document"
        && /^\/(?:app(?:[/?]|$)|$)/.test(url || "");
}

function guarded(handler) {
    return (req, res) => {
        if (requestAllowed(req)) return handler(req, res);
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("The TraceTray demo only answers on localhost.");
    };
}

module.exports = { startRefusal, requestAllowed, guarded };
