const { interpretClusters } = require("../../server/src/lib/interpretClusters");

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", () => {
    const named = JSON.parse(input).map(run => {
        const stories = interpretClusters({ desktop: run }).cluster_stories;
        return Object.fromEntries(run.clusters.map(c => [c.id, stories[c.id]?.headline ?? null]));
    });
    process.stdout.write(JSON.stringify(named));
});
