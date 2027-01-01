import assert from "node:assert/strict";
import { test } from "node:test";
import { answerQuestion, claudeAnswerer, keyName } from "../src/answer.js";
import { buildIndex, chunkPages } from "../src/store.js";
import { fakeCrawl } from "./fixture.js";

const siteFrom = (pages) => {
  const chunks = chunkPages(pages);
  return { id: "s", name: "Shop", url: "https://shop.example/", whatsapp: "250788123456", chunks, index: buildIndex(chunks) };
};

test("big sites send only the matching passages", async () => {
  const filler = Array.from({ length: 120 }, (_, i) => ({
    url: `https://shop.example/p${i}`,
    title: `Item ${i}`,
    text: `Item number ${i} unique${i} ${"lorem ipsum dolor sit amet ".repeat(25)}`,
  }));
  const site = siteFrom([...fakeCrawl.pages, ...filler]);
  let sent;
  const { answer, results } = await answerQuestion({
    site,
    question: "red sneakers price",
    answerer: async (req) => ((sent = req), "45,000 RWF"),
  });
  assert.equal(answer, "45,000 RWF");
  assert.equal(sent.siteText, null);
  assert.match(sent.messages[0].content, /<excerpts>[\s\S]*45,000 RWF/);
  assert.match(sent.system, /WhatsApp \+250788123456/);
  assert.match(results[0].url, /products$/);
});

test("a failed answer still returns the matching pages", async () => {
  const site = siteFrom(fakeCrawl.pages);
  const { answer, results } = await answerQuestion({
    site,
    question: "red sneakers",
    answerer: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(answer, null);
  assert.ok(results.length);
});

test("sends the documented request to Claude and handles refusals", async () => {
  const requests = [];
  let reply = { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Hello" }] };
  const client = { beta: { messages: { create: async (r) => (requests.push(r), reply) } } };
  const answer = claudeAnswerer({ client });
  assert.equal(await answer({ system: "S", siteText: "<website>x</website>", messages: [{ role: "user", content: "hi" }] }), "Hello");
  const r = requests[0];
  assert.equal(r.model, "claude-opus-5-5");
  assert.equal(r.fallbacks, "default");
  assert.deepEqual(r.betas, ["server-side-fallback-2026-07-01"]);
  assert.deepEqual(r.system[1].cache_control, { type: "ephemeral" });
  reply = { stop_reason: "refusal", content: [] };
  assert.equal(await answer({ system: "S", messages: [{ role: "user", content: "hi" }] }), null);
});

test("each site's key setting has a predictable name", () => {
  assert.equal(keyName("kigali-kicks"), "SITEAGENT_KEY_KIGALI_KICKS");
  assert.equal(keyName("oteniyatobi-vercel-app"), "SITEAGENT_KEY_OTENIYATOBI_VERCEL_APP");
});
