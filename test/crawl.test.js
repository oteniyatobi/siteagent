import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { crawlSite, findContacts } from "../src/crawl.js";
import { startFixture } from "./fixture.js";

let fixture;
before(async () => (fixture = await startFixture()));
after(() => fixture?.close());

test("reads every linked page of the site, including text added by JavaScript", async () => {
  const site = await crawlSite(fixture.url, { allowPrivate: true });
  const paths = site.pages.map((p) => new URL(p.url).pathname).sort();
  assert.deepEqual(paths, ["/", "/app", "/contact", "/products"]);
  assert.match(site.pages.find((p) => p.url.endsWith("/app")).text, /EU 42 is about UK 8/);
  assert.equal(site.name, "Kigali Kicks");
  assert.equal(site.contacts.whatsapp, "250788123456");
  assert.equal(site.contacts.phone, "+250788123456");
});

test("follows a redirect to the site's main address", async () => {
  const { createServer } = await import("node:http");
  const { listen } = await import("./fixture.js");
  const old = await listen(createServer((req, res) => res.writeHead(308, { location: `${fixture.url}/` }).end()));
  try {
    const site = await crawlSite(old.url, { allowPrivate: true, maxPages: 2 });
    assert.equal(site.url, `${fixture.url}/`);
    assert.equal(site.pages.length, 2);
  } finally {
    await old.close();
  }
});

test("stops at the page limit", async () => {
  const site = await crawlSite(fixture.url, { allowPrivate: true, maxPages: 2 });
  assert.equal(site.pages.length, 2);
});

test("refuses private addresses unless allowed", async () => {
  await assert.rejects(crawlSite(fixture.url), /private network/);
});

test("finds contacts in links", () => {
  assert.deepEqual(findContacts(["https://api.whatsapp.com/send?phone=+234 801 234 5678", "mailto:hi@shop.ng?subject=x"]), {
    whatsapp: "2348012345678",
    phone: null,
    email: "hi@shop.ng",
  });
});
