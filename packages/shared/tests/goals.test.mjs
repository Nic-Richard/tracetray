import test from "node:test";
import assert from "node:assert/strict";
import { clickLabel, clickMatch, describeGoal, formLabel, goalAppliesToPage, parseGoalTarget, rateRange } from "../src/goals.ts";

test("goal targets convert percentages, accept decimal commas and distinguish blank from invalid zero", () => {
  assert.deepEqual(parseGoalTarget(""), { target: null });
  assert.equal(parseGoalTarget(" 2,5 ").target, 0.025);
  assert.equal(parseGoalTarget("100").target, 1);
  assert.equal(parseGoalTarget(".01").target, 0.0001);
  for (const value of ["0", "-5", "100.1", "NaN", "Infinity", "1e2", "0x10", "2,3,4"]) assert.ok(parseGoalTarget(value).error, value);
});

test("goal descriptions follow match precedence and tolerate old page values", () => {
  assert.equal(describeGoal({ type: "click", match: { id: "buy", href: "/buy", text: "Buy" } }), "Clicks #buy");
  assert.equal(describeGoal({ type: "form", match: { name: "newsletter" } }), "Sends the form “newsletter”");
  assert.equal(formLabel({ id: "signup", name: "fallback", action: null }), "Form #signup");
  assert.equal(describeGoal({ type: "page", match: { page: "bad old value" } }), "Goes on to bad old value");
  assert.equal(describeGoal({ type: "page", match: { page: "https://example.com/thanks" } }), "Goes on to /thanks");
});

test("main goals apply to their scope and exclude their own destination page", () => {
  const goal = { type: "page", match: { page: "https://example.com/thanks" }, pages: ["https://example.com/cart"] };
  assert.equal(goalAppliesToPage(goal, "https://example.com/cart"), true);
  assert.equal(goalAppliesToPage(goal, "https://example.com/other"), false);
  assert.equal(goalAppliesToPage({ ...goal, pages: [] }, goal.match.page), false);
  assert.equal(goalAppliesToPage({ type: "click", match: { text: "Buy" }, pages: [] }, "https://example.com/"), true);
});

test("picked clicks match like the Clicks tab: link address first, then text, then ID", () => {
  assert.deepEqual(clickMatch({ tag: "A", id: "cta", text: "Start trial", href: "/pricing" }), { href: "/pricing" });
  assert.deepEqual(clickMatch({ tag: "BUTTON", id: "go", text: "Open pack", href: null }), { text: "Open pack", tag: "BUTTON" });
  assert.deepEqual(clickMatch({ tag: "BUTTON", id: "menu", text: null, href: null }), { id: "menu" });
  assert.equal(clickLabel({ tag: "A", id: null, text: "Pricing", href: "/pricing" }), "“Pricing”, link to /pricing");
  assert.equal(clickLabel({ tag: "BUTTON", id: null, text: "Open pack", href: null }), "“Open pack” button");
});

test("a rate's range narrows with more visits and stays inside 0 to 1", () => {
  const small = rateRange(4, 10), large = rateRange(400, 1000);
  assert.ok(small[1] - small[0] > large[1] - large[0]);
  assert.ok(large[0] < 0.4 && large[1] > 0.4);
  assert.deepEqual(rateRange(0, 0), null);
  assert.ok(rateRange(0, 20)[0] === 0 && rateRange(20, 20)[1] === 1);
});
