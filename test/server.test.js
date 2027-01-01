import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { clientIp, createServer } from "../src/server.js";
import { saveSite } from "../src/store.js";
import { fakeCrawl, listen } from "./fixture.js";

let dataDir, app, calls;
before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "siteagent-"));
  await saveSite(dataDir, fakeCrawl, { id: "kicks" });
  calls = [];
  const answerer = async (request) => {
    calls.push(request);
    return "Red running sneakers cost 45,000 RWF.";
  };
  app = await listen(createServer({ dataDir, answerer, perMinute: 20 }));
});
after(async () => {
  await app?.close();
  await rm(dataDir, { recursive: true, force: true });
});

const ask = (body) =>
  fetch(`${app.url}/sites/kicks/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("gives the widget the site's name and WhatsApp", async () => {
  const res = await fetch(`${app.url}/sites/kicks`);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  const info = await res.json();
  assert.equal(info.name, "Kigali Kicks");
  assert.equal(info.whatsapp, "250788123456");
});

test("answers questions with an answer and source pages", async () => {
  const res = await ask({ query: "price of red sneakers", prev: [{ role: "assistant", content: "Hi" }, { role: "user", content: "hello" }, { role: "assistant", content: "Hi!" }] });
  const data = await res.json();
  assert.equal(data.answer, "Red running sneakers cost 45,000 RWF.");
  assert.match(data.results[0].url, /products$/);
  const sent = calls.at(-1);
  assert.match(sent.system, /Kigali Kicks/);
  assert.deepEqual(sent.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(sent.messages.at(-1).content, "price of red sneakers");
  assert.match(sent.siteText, /45,000 RWF/);
});

test("list mode returns pages only, NLWeb style, over GET", async () => {
  const data = await (await fetch(`${app.url}/sites/kicks/ask?query=open+saturday&mode=list`)).json();
  assert.equal(data.answer, null);
  assert.match(data.results[0].url, /contact$/);
  assert.ok(data.query_id);
});

test("rejects bad requests", async () => {
  assert.equal((await fetch(`${app.url}/sites/nope/ask?query=x`)).status, 404);
  assert.equal((await fetch(`${app.url}/sites/..%2Fetc/ask?query=x`)).status, 404);
  assert.equal((await ask({ query: " " })).status, 400);
  assert.equal((await ask({ query: "x".repeat(40000) })).status, 413);
});

test("serves the widget script", async () => {
  const res = await fetch(`${app.url}/widget.js`);
  assert.match(res.headers.get("content-type"), /javascript/);
  assert.match(await res.text(), /attachShadow/);
});

test("AI agents can use the site over MCP", async () => {
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/sites/kicks/mcp`)));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["about", "ask", "search"]);
  const result = await client.callTool({ name: "ask", arguments: { question: "red sneakers price" } });
  assert.match(result.content[0].text, /45,000 RWF/);
  await client.close();
});

test("limits how many questions one visitor can ask a minute", async () => {
  let last;
  for (let i = 0; i < 25; i++) last = await fetch(`${app.url}/sites/kicks/ask?query=shoes&mode=list`);
  assert.equal(last.status, 429);
});

test("behind a host's proxy, limits by the visitor's address, not the proxy's", async () => {
  const req = (headers) => ({ headers, socket: { remoteAddress: "10.0.0.1" } });
  assert.equal(clientIp(req({}), undefined), "10.0.0.1");
  assert.equal(clientIp(req({ "x-forwarded-for": "6.6.6.6, 41.186.1.2" }), "X-Forwarded-For"), "41.186.1.2");
  assert.equal(clientIp(req({ "true-client-ip": "41.186.1.2" }), "true-client-ip"), "41.186.1.2");
  assert.equal(clientIp(req({}), "x-forwarded-for"), "10.0.0.1");

  const proxied = await listen(createServer({ dataDir, answerer: null, perMinute: 2, ipHeader: "x-forwarded-for" }));
  try {
    const from = (ip) => fetch(`${proxied.url}/sites/kicks/ask?query=shoes&mode=list`, { headers: { "x-forwarded-for": ip } });
    assert.equal((await from("1.1.1.1")).status, 200);
    assert.equal((await from("1.1.1.1")).status, 200);
    assert.equal((await from("1.1.1.1")).status, 429);
    assert.equal((await from("2.2.2.2")).status, 200, "another visitor is not blocked");
  } finally {
    await proxied.close();
  }
});

test("a site with its own key is answered and billed on that key, and the key never leaves the server", async () => {
  await saveSite(dataDir, fakeCrawl, { id: "paying-shop" });
  const used = [];
  const clientFor = (apiKey) => ({
    beta: {
      messages: {
        create: async () => (used.push(apiKey), { stop_reason: "end_turn", content: [{ type: "text", text: "From the shop's own key." }] }),
      },
    },
  });
  const keys = { "paying-shop": "sk-ant-shop-secret" };
  const shared = async () => "From the shared key.";
  const server = await listen(createServer({ dataDir, answerer: shared, keyFor: (id) => keys[id], clientFor }));
  try {
    const askSite = async (id) => (await fetch(`${server.url}/sites/${id}/ask?query=sneakers`)).text();
    const own = await askSite("paying-shop");
    assert.equal(JSON.parse(own).answer, "From the shop's own key.");
    assert.deepEqual(used, ["sk-ant-shop-secret"]);
    assert.equal(JSON.parse(await askSite("kicks")).answer, "From the shared key.", "sites without a key use the shared one");

    const info = await (await fetch(`${server.url}/sites/paying-shop`)).text();
    for (const body of [own, info]) assert.ok(!body.includes("sk-ant"), "the key is never sent to visitors");

    keys["paying-shop"] = "sk-ant-new-key";
    await askSite("paying-shop");
    assert.equal(used.at(-1), "sk-ant-new-key", "a replaced key is used straight away");
  } finally {
    await server.close();
  }
});
