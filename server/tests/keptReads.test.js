const assert = require("node:assert/strict");
const { test } = require("node:test");
const { keptRead, forgetReads } = require("../src/lib/keptReads");

function clock() {
    let at = 0;
    return { now: () => at, pass: ms => { at += ms; } };
}

test("a slow read is kept for five minutes and a quick one isn't", async () => {
    const time = clock();
    let loads = 0;
    const slow = () => keptRead("s1", ["a"], async () => { time.pass(3000); return ++loads; }, { now: time.now });
    assert.equal(await slow(), 1);
    assert.equal(await slow(), 1);
    time.pass(5 * 60 * 1000);
    assert.equal(await slow(), 2);
    const quick = () => keptRead("s1", ["b"], async () => ++loads, { now: time.now });
    assert.notEqual(await quick(), await quick());
});

test("requests at once share a read, and forgetting a site or failing drops it", async () => {
    const time = clock();
    let loads = 0, finish;
    const load = () => { loads++; return new Promise(resolve => { finish = resolve; }); };
    const first = keptRead("s2", ["a"], load, { now: time.now }), second = keptRead("s2", ["a"], load, { now: time.now });
    time.pass(3000);
    finish("done");
    assert.deepEqual(await Promise.all([first, second]), ["done", "done"]);
    assert.equal(loads, 1);
    forgetReads("s2");
    await assert.rejects(keptRead("s2", ["a"], async () => { throw new Error("no"); }, { now: time.now }), /no/);
    assert.equal(await keptRead("s2", ["a"], async () => "again", { now: time.now }), "again");
});
