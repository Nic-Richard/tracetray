// Must load first: it clears the environment and replaces Clerk before the server reads either.
const Module = require("node:module");
const { startRefusal } = require("./guard.cjs");
const { USER_ID, EMAIL } = require("./identity.cjs");

const refusal = startRefusal(process.env);
if (refusal) {
    console.error(`The demo won't start: ${refusal}.`);
    process.exit(1);
}

const KEEP = new Set(["PATH", "HOME", "LANG", "TZ", "MONGODB_URI", "PORT", "PAGESHOT_DIR", "PAGESHOT_BROWSER", "DEMO_VISITORS"]);
for (const name of Object.keys(process.env)) if (!KEEP.has(name)) delete process.env[name];
Object.assign(process.env, { NODE_ENV: "development", CLERK_PUBLISHABLE_KEY: "demo", STRIPE_SECRET_KEY: "sk_test_demo_placeholder" });

const clerk = {
    clerkMiddleware: () => (req, res, next) => next(),
    getAuth: () => ({ userId: USER_ID }),
    clerkClient: { users: {
        getUser: async () => ({ emailAddresses: [{ emailAddress: EMAIL }] }),
        deleteUser: async () => { throw new Error("the demo account can't be deleted"); }
    } }
};
// server.js reads the repository's .env through dotenv, which can hold live keys.
const dotenv = { config: () => ({ parsed: {} }) };

const load = Module._load;
Module._load = function (request) {
    if (request === "@clerk/express") return clerk;
    if (request === "dotenv") return dotenv;
    return load.apply(this, arguments);
};
