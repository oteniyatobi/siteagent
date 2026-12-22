import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "../src/server.js";
import { saveSite } from "../src/store.js";
import { fakeCrawl, listen, startFixture } from "./fixture.js";

let dataDir, app, shop, browser;
before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "siteagent-w-"));
  await saveSite(dataDir, fakeCrawl, { id: "kicks" });
  const answerer = async ({ messages }) =>
    messages.at(-1).content.includes("trick")
      ? `<img src=x onerror="window.hacked=1"> see https://kigalikicks.example/products`
      : "They cost 45,000 RWF.";
  app = await listen(createServer({ dataDir, answerer }));
  shop = await startFixture({ widget: `<script src="${app.url}/widget.js" data-site="kicks" defer></script>` });
  browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
});
after(async () => {
  await browser?.close();
  await shop?.close();
  await app?.close();
  await rm(dataDir, { recursive: true, force: true });
});

test("a visitor opens the chat, asks a question and gets an answer with links", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${shop.url}/widget-test`);
  await page.getByRole("button", { name: "Ask a question" }).click();
  await page.getByText("Ask Kigali Kicks").waitFor();
  assert.equal(await page.getByRole("link", { name: /WhatsApp/ }).getAttribute("href"), "https://wa.me/250788123456");

  await page.getByLabel("Your question").fill("How much are red sneakers?");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("They cost 45,000 RWF.").waitFor();
  assert.ok(await page.getByRole("link", { name: /Products/ }).count());

  // Replies are shown as text, never as HTML.
  await page.getByLabel("Your question").fill("trick");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/onerror/).waitFor();
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(await page.getByRole("link", { name: "https://kigalikicks.example/products" }).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});
