import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex, chunkPages, search, siteId, tokenize, validId } from "../src/store.js";
import { fakeCrawl } from "./fixture.js";

test("tokenize drops common words and plurals", () => {
  assert.deepEqual(tokenize("What are the prices of your Sneakers?"), ["price", "sneaker"]);
  assert.deepEqual(tokenize("Café ouvert"), ["cafe", "ouvert"]);
});

test("chunks drop text repeated on every page", () => {
  const pages = [
    { url: "a", title: "A", text: "Same footer on every page here\nPage A has its own text" },
    { url: "b", title: "B", text: "Same footer on every page here" },
  ];
  const chunks = chunkPages(pages, 30);
  assert.equal(chunks.filter((c) => c.text.includes("Same footer")).length, 1);
});

test("search finds the right page", () => {
  const index = buildIndex(chunkPages(fakeCrawl.pages));
  const [best] = search(index, "how much are red sneakers?");
  assert.match(best.url, /products$/);
  assert.match(search(index, "opening hours Saturday")[0].url, /contact$/);
  assert.deepEqual(search(index, "zebra"), []);
});

test("site ids are safe file names", () => {
  assert.equal(siteId("https://www.Kigali-Kicks.rw/shop"), "kigali-kicks-rw");
  assert.equal(validId("../secrets"), false);
  assert.equal(validId("kigali-kicks-rw"), true);
});
