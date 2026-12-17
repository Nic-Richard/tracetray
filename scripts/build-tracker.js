const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");

const SOURCE_URL = "https://github.com/Nic-Richard/tracetray/blob/main/client/tracker.js";

const outfile = process.argv[2];
if (!outfile) {
    console.error("Usage: npm run build:tracker -- <output file>");
    process.exit(1);
}

buildSync({
    entryPoints: [path.join(__dirname, "..", "client", "tracker.js")],
    outfile,
    minify: true,
    // Minifying can otherwise add syntax newer than the tracker's, which older browsers can't parse.
    target: "es2018",
    legalComments: "none",
    banner: { js: `/* TraceTray tracker. Readable source: ${SOURCE_URL} */` }
});
console.log(`Built the tracker: ${fs.statSync(outfile).size} bytes`);
