// Compose sets this: inside its container the server has to listen beyond loopback for the web container to reach it.
const inContainer = process.env.TRACETRAY_DEMO_CONTAINER === "1";
require("./isolate.cjs");
const http = require("node:http");
const path = require("node:path");
const { guarded } = require("./guard.cjs");

const createServer = http.createServer;
http.createServer = (...args) => {
    const server = createServer(...args.map(arg => (typeof arg === "function" ? guarded(arg) : arg)));
    const listen = server.listen.bind(server);
    if (!inContainer) server.listen = (port, host, ...rest) => listen(port, "127.0.0.1", ...rest);
    return server;
};

require(path.join(__dirname, "..", "..", "server", "server.js"));
