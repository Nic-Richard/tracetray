import assert from "node:assert/strict";
import test from "node:test";
import { alikeNote, analysisAdvice, analysisPeriod, analysisScope, findingScope, deviceGoal, goalDrivers, groupCountNote, inactiveVisits, traitRows, visitCount, visitorIntro, visitorTypes, whatPeopleDid, smallSampleNote, earlySignLines } from "../src/analysis.ts";
import { groupColorSlots } from "../src/palette.ts";

function fixture() {
  return {
    session_count: 80, inactive_count: 20, structure: "clear",
    clusters: [
      { id: 0, label: "Smaller group", n: 20, feature_means: {}, goal_hits: { buy: 2 } },
      { id: 1, label: "Larger group", n: 60, feature_means: {}, goal_hits: { buy: 30 } }
    ],
    goal: { id: "buy", name: "Buy" }, inactive_goal_hits: { buy: 1 },
    interpretation: { cluster_stories: { 1: { headline: "Deciders", key: "quick_deciders", goal: { rate: 0.5, average: 0.33 } } } }
  };
}

test("recorded finding scope survives independently of later analyses and includes merged evidence", () => {
  const scope = { from: "2026-09-01", to: "2026-10-01", window_days: 90, limit: 20000, at_limit: false, excluded_detail: 5, excluded_events: 3 };
  const finding = { device: "mobile", session_count: 200, inactive_count: 10, scope,
    related_scopes: [{ device: "desktop", session_count: 300, inactive_count: 15, scope }] };
  assert.match(findingScope(finding), /200 mobile visits/);
  assert.match(findingScope(finding), /300 desktop visits/);
  assert.match(findingScope(finding), /5 visits without full detail and 3/);
  assert.match(findingScope(finding), /10 visits without recorded interaction/);
});

test("shares and goal averages include visits that never interacted", () => {
  const result = fixture();
  assert.equal(visitCount(result, "desktop"), 100);
  assert.deepEqual(visitorTypes(result, "desktop").map(row => [row.headline, row.share]), [["Deciders", 0.6], ["Smaller group", 0.2]]);
  assert.deepEqual(deviceGoal(result, "desktop"), { name: "Buy", rate: 0.33 });
  assert.deepEqual(inactiveVisits(result, "desktop"), { count: 20, share: 0.2, goal: { name: "Buy", rate: 0.05 } });
});

test("older analysis names still work and missing phone analysis stays empty", () => {
  const result = fixture();
  result.ai_interpretation = result.interpretation;
  delete result.interpretation;
  assert.equal(visitorTypes(result, "desktop")[0].headline, "Deciders");
  assert.equal(visitCount(result, "mobile"), 0);
  assert.deepEqual(visitorTypes(result, "mobile"), []);
  assert.equal(deviceGoal(result, "mobile"), null);
  assert.equal(inactiveVisits(result, "mobile"), null);
});

test("unreliable groups get the alike explanation and no stale suggestions", () => {
  const result = fixture();
  result.structure = "none";
  result.interpretation.alike = { desktop: "Visitors behave alike." };
  result.interpretation.advice = [{ action: "Move the button", evidence: "Measured clicks", device: "desktop", group: "Deciders" }];
  assert.match(alikeNote(result, "desktop"), /^No reliable groups found/);
  assert.match(visitorIntro(result, "desktop", 2), /No reliable groups found/);
  assert.deepEqual(analysisAdvice(result), []);
  result.structure = "some";
  result.session_count = 160;
  assert.match(visitorIntro(result, "desktop", 2), /groups overlap/);
  assert.equal(analysisAdvice(result).length, 1);
  result.interpretation.advice[0].evidence = "";
  assert.deepEqual(analysisAdvice(result), []);
});

test("groups from fewer than 100 analysed visits are early signs with no suggestions", () => {
  const result = fixture();
  result.interpretation.advice = [{ action: "Move the button", evidence: "Measured clicks", device: "desktop", group: "Deciders" }];
  assert.match(visitorIntro(result, "desktop", 2), /too few visits to suggest changes/);
  assert.deepEqual(analysisAdvice(result), []);
  result.session_count = 100;
  assert.doesNotMatch(visitorIntro(result, "desktop", 2), /too few/);
  assert.equal(analysisAdvice(result).length, 1);
});

test("phone groups use their own stories, counts and inactive visitors", () => {
  const result = fixture();
  result.mobile = { session_count: 10, inactive_count: 5, clusters: [{ id: 0, label: "Readers", n: 10, feature_means: {} }] };
  result.interpretation.mobile_cluster_stories = { 0: { headline: "Phone readers" } };
  assert.equal(visitCount(result, "mobile"), 15);
  assert.equal(visitorTypes(result, "mobile")[0].headline, "Phone readers");
  assert.equal(visitorTypes(result, "mobile")[0].share, 2 / 3);
  assert.equal(inactiveVisits(result, "mobile").goal, null);
});

test("trait units and marker positions compare against the same scale", () => {
  const traits = traitRows([
    { feature: "click_rate", value: 0.1, page_average: 0.05, description: "click more" },
    { feature: "dwell_before_tap", value: 1500, page_average: 3000, description: "tap sooner" },
    { feature: "spatial_entropy", value: Math.log2(9), page_average: 0, description: "cover the page" },
    { feature: "pause_rate", value: 0, page_average: 0, description: "never pause" }
  ]);
  assert.equal(traits[0].value, "6.0");
  assert.equal(traits[0].average, "3.0");
  assert.equal(traits[0].valuePosition, 0.75);
  assert.deepEqual([traits[1].barStart, traits[1].barWidth], [0.25, 0.25]);
  for (const trait of traits) assert.equal(trait.averagePosition, 0.5);
  assert.equal(traits[1].value, "1.5 s");
  assert.equal(traits[2].value, "100%");
  assert.equal(traits[2].valuePosition, 1);
  assert.equal(traits[3].barWidth, 0);
  for (const value of [NaN, Infinity, -1]) assert.deepEqual(traitRows([{ feature: "click_rate", value, page_average: 0 }]), []);
  assert.deepEqual(traitRows([{ feature: "unknown", value: 1, page_average: 1 }]), []);
});

test("group colours stay stable and conflicting preferences get separate slots", () => {
  assert.deepEqual(groupColorSlots(["deep_readers", "skimmers", "typical"]), [0, 1, 5]);
  const slots = groupColorSlots(["deep_readers", "methodical", "m_readers", "unknown", undefined]);
  assert.equal(new Set(slots).size, slots.length);
  assert.deepEqual(groupColorSlots(["quick_deciders"]), [1]);
  assert.deepEqual(groupColorSlots(["constructor", "__proto__"]), [0, 1]);
});

test("a group's age reads New, Since a date, or nothing on its first tracked analysis", () => {
  const result = fixture();
  result.ran_at = "2026-10-26T06:00:00Z";
  result.clusters[0].track = { id: "a", since: "2026-10-26T06:00:00Z", new: true };
  result.clusters[1].track = { id: "b", since: "2026-10-05T06:00:00Z" };
  assert.deepEqual(visitorTypes(result, "desktop").map(row => row.age), ["Since Oct 5", "New"]);
  result.clusters[0].track = { id: "a", since: "2026-10-26T06:00:00Z" };
  assert.equal(visitorTypes(result, "desktop")[1].age, null);
});

test("goal patterns read as plain sentences, and older results keep their own wording", () => {
  const result = fixture();
  result.goal_patterns = { goal: "Added to cart", visits: 900, reached: 200, tried: 14, after_s: 10, patterns: [
    { fact: "Clicked “Size guide”", with: { visits: 300, reached: 120 }, without: { visits: 600, reached: 80 } }
  ] };
  const drivers = goalDrivers(result, "desktop");
  assert.match(drivers.intro, /900 desktop visits were still on the page after 10 seconds, and 200 of them went on to reach Added to cart/);
  assert.match(drivers.intro, /14 patterns were checked/);
  assert.deepEqual(drivers.lines, ["Clicked “Size guide”: 40% went on to reach Added to cart (300 visits), against 13% for the rest."]);
  delete result.goal_patterns.after_s;
  result.goal_patterns.patterns = [
    { fact: "Clicked “Size guide”", with: { visits: 300, reached: 120 }, without: { visits: 600, reached: 80 }, holds: true },
    { fact: "Came back to “What hikers say”", with: { visits: 100, reached: 40 }, without: { visits: 800, reached: 160 }, holds: false }
  ];
  const older = goalDrivers(result, "desktop");
  assert.match(older.intro, /900 desktop visits, 200 reached Added to cart/);
  assert.deepEqual(older.lines, [
    "Clicked “Size guide”: 40% reached Added to cart (300 visits), against 13% for the rest.",
    "Came back to “What hikers say”: 40% reached Added to cart (100 visits), against 20% for the rest. Mostly explained by those visits being longer."
  ]);
  result.goal_patterns.patterns = [];
  assert.equal(goalDrivers(result, "desktop"), null);
});

test("scope keeps device periods and exclusions separate without inventing legacy dates", () => {
  const result = fixture();
  assert.match(analysisPeriod(result, "desktop"), /weren't saved/);
  result.scope = { from: "2026-08-01T01:00:00Z", to: "2026-10-27T00:00:00Z", window_days: 90, limit: 20000, at_limit: true, excluded_detail: 12, excluded_events: 3 };
  result.mobile = { session_count: 25, inactive_count: 5, clusters: [], scope: { ...result.scope, from: "2026-10-01T00:00:00Z", at_limit: false } };
  assert.match(analysisScope(result, "desktop"), /80 desktop visits/);
  assert.match(analysisScope(result, "desktop"), /Aug 1, 2026 to Oct 27, 2026 \(UTC\)/);
  assert.match(analysisScope(result, "desktop"), /12 visits without full detail and 3 without recorded events excluded/);
  assert.match(analysisScope(result, "desktop"), /earlier visits are excluded/);
  assert.match(analysisScope(result, "mobile"), /25 mobile visits/);
  assert.match(analysisScope(result, "mobile"), /Oct 1, 2026/);
  assert.match(analysisScope(result, "mobile"), /90-day analysis window/);
  result.k_rationale = { goal_informed: true };
  assert.match(groupCountNote(result, "desktop"), /Goal outcomes helped choose/);
  result.k_rationale.goal_informed = false;
  assert.equal(groupCountNote(result, "desktop"), null);
  delete result.k_rationale.goal_informed;
  assert.match(groupCountNote(result, "desktop"), /doesn't record whether/);
});

test("what people did counts each visit once, under the last thing it did", () => {
  const dot = (depth, acted) => [0, 0, 0, -1, depth, 0, 0, acted];
  const field = { visits: 4, dots: [dot(10, 0), dot(60, 0), dot(90, 1), dot(5, 1)], sources: [], weeks: { from: 0, n: 1 }, explained: 0.5 };
  const sections = [{ name: "Top", from: 0 }, { name: "Next", from: 0.4 }];
  const did = whatPeopleDid(field, sections, 4);
  assert.equal(did.total, 8);
  assert.deepEqual(did.rows.map(r => [r.key, r.share]), [["left", 0.5], ["stayed", 0.125], ["read", 0.125], ["acted", 0.25]]);
  assert.equal(did.noLayout, false);
  assert.equal(whatPeopleDid(field, [], 0).noLayout, true);
  assert.equal(whatPeopleDid({ ...field, dots: [] }, sections, 0), null);
});

test("a small sample is named with its size, and a big one says nothing", () => {
  assert.match(smallSampleNote(40, "desktop"), /^This is 40 desktop visits\./);
  assert.match(smallSampleNote(1, "mobile"), /1 mobile visit\./);
  assert.equal(smallSampleNote(100, "desktop"), null);
  assert.equal(smallSampleNote(0, "desktop"), null);
});

test("an early sign says how often chance does that and what would settle it", () => {
  const found = { goal: "Added to cart", visits: 150, reached: 60, patterns: [], early: [
    { fact: "Clicked “Size guide”", with: { visits: 40, reached: 20 }, without: { visits: 110, reached: 40 }, chance_in: 8, needs: 550 },
    { fact: "Came from Google", with: { visits: 30, reached: 6 }, without: { visits: 120, reached: 54 }, chance_in: 5, needs: null }
  ] };
  const result = { goal_patterns: found, session_count: 150, clusters: [] };
  const [first, second] = earlySignLines(result, "desktop");
  assert.match(first, /20 of 40 went on to reach Added to cart, against 40 of 110 without it\. .*1 page in 8.*About 550 visits/);
  assert.match(second, /a lot more visits/);
  assert.deepEqual(earlySignLines({ goal_patterns: { ...found, early: [] } }, "desktop"), []);
});
