import assert from "node:assert/strict";
import { test } from "node:test";
import { journeyLabel, pageNamer } from "../src/format.ts";

test("pages that would read the same get their address, and others don't", () => {
  const pages = ["https://x.example/men/boots", "https://x.example/women/boots", "https://x.example/about"];
  const name = pageNamer(pages);
  assert.deepEqual(pages.map(name), ["Boots (/men/boots)", "Boots (/women/boots)", "About"]);
  assert.equal(journeyLabel(`${pages[0]} -> ${pages[2]}`, name), "Boots (/men/boots) → About");
});
