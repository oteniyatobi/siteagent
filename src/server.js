import { readFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { answerQuestion, claudeAnswerer, perSiteAnswerers } from "./answer.js";
import { defaultDataDir, loadSite } from "./store.js";

const here = dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 32 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "content-type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BODY) throw new HttpError(413, "Request is too large");
    parts.push(part);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new HttpError(400, "Body must be JSON");
  }
}

/** Keeps only a short, well-formed chat history from the widget. */
function cleanHistory(prev) {
  if (!Array.isArray(prev)) return [];
  const turns = prev
    .filter((m) => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string" && m.content.trim())
    .slice(-6)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns.filter((m, i) => i === 0 || m.role !== turns[i - 1].role);
}

function rateLimiter(perMinute) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60000);
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10000) hits.clear();
    return recent.length <= perMinute;
  };
}

function mcpFor(site, ask) {
  const server = new McpServer({ name: `siteagent-${site.id}`, version: "0.1.0" });
  const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
  server.registerTool(
    "ask",
    {
      description: `Ask ${site.name} (${site.url}) a question. Answers come only from the site's own pages, with links.`,
      inputSchema: { question: z.string().min(1).max(500) },
    },
    async ({ question }) => text(await ask(site, question, [], "generate")),
  );
  server.registerTool(
    "search",
    {
      description: `Search the pages of ${site.name} (${site.url}) and get the best matching passages.`,
      inputSchema: { query: z.string().min(1).max(500) },
    },
    async ({ query }) => text(await ask(site, query, [], "list")),
  );
  server.registerTool(
    "about",
    { description: `What ${site.name} is, its contact details and its pages.`, inputSchema: {} },
    async () => text(publicInfo(site, true)),
  );
  return server;
}

function publicInfo(site, withPages = false) {
  const info = { id: site.id, name: site.name, url: site.url, whatsapp: site.whatsapp, readAt: site.readAt, pages: site.pages.length };
  if (withPages) info.pageList = site.pages.slice(0, 100);
  return info;
}

/**
 * The SiteAgent server. Every site the owner has added gets:
 *   /sites/<id>        basic details (used by the widget)
 *   /sites/<id>/ask    questions in plain language, NLWeb style (GET ?query= or POST JSON)
 *   /sites/<id>/mcp    the same, as an MCP server for AI agents
 */
/**
 * The visitor's address, for the rate limit. Behind a host's proxy every request comes from the proxy,
 * so set ipHeader (SITEAGENT_IP_HEADER) to the header the host puts the visitor's address in.
 * For X-Forwarded-For the last entry is used: the proxy adds it, so a visitor can't fake it.
 */
export function clientIp(req, ipHeader) {
  const value = ipHeader && req.headers[ipHeader.toLowerCase()];
  const last = String(Array.isArray(value) ? value.at(-1) : value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  return last || req.socket.remoteAddress || "unknown";
}

export function createServer({
  dataDir = defaultDataDir(),
  answerer = claudeAnswerer(),
  perMinute = 30,
  ipHeader = process.env.SITEAGENT_IP_HEADER,
  keyFor,
  clientFor,
} = {}) {
  const answererFor = perSiteAnswerers({ shared: answerer, keyFor, clientFor });
  const cache = new Map();
  const allow = rateLimiter(perMinute);
  const getSite = async (id) => {
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < 60000) return hit.site;
    const site = await loadSite(dataDir, id);
    if (site) cache.set(id, { site, at: Date.now() });
    return site;
  };
  const ask = async (site, query, prev, mode) => ({
    query_id: randomUUID(),
    query,
    site: site.id,
    ...(await answerQuestion({ site, question: query, history: prev, answerer: mode === "list" ? null : answererFor(site) })),
  });

  return createHttpServer(async (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type, mcp-protocol-version, mcp-session-id");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return send(res, 204, "");
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/widget.js") {
        res.setHeader("cache-control", "public, max-age=300");
        return send(res, 200, await readFile(join(here, "..", "public", "widget.js"), "utf8"), "text/javascript; charset=utf-8");
      }
      if (url.pathname === "/") return send(res, 200, { name: "SiteAgent", ok: true });

      const match = url.pathname.match(/^\/sites\/([a-z0-9-]{1,60})(\/ask|\/mcp)?\/?$/);
      if (!match) throw new HttpError(404, "Not found");
      const site = await getSite(match[1]);
      if (!site) throw new HttpError(404, "This site has not been added");
      const route = match[2];
      if (!route) return send(res, 200, publicInfo(site));

      const caller = clientIp(req, ipHeader);
      if (!allow(`${caller} ${site.id}`)) throw new HttpError(429, "Too many questions. Please wait a minute.");

      if (route === "/ask") {
        if (!["GET", "POST"].includes(req.method)) throw new HttpError(405, "Use GET or POST");
        const body = req.method === "POST" ? await readJson(req) : {};
        const query = String(body.query ?? url.searchParams.get("query") ?? "").trim().slice(0, 500);
        if (!query) throw new HttpError(400, "Send a query");
        let prev = body.prev;
        if (!prev && url.searchParams.get("prev")) {
          try {
            prev = JSON.parse(url.searchParams.get("prev"));
          } catch {
            prev = [];
          }
        }
        const mode = body.mode ?? url.searchParams.get("mode") ?? "generate";
        return send(res, 200, await ask(site, query, cleanHistory(prev), mode));
      }

      // MCP over HTTP, without sessions: each request gets a fresh server.
      const server = mcpFor(site, ask);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        transport.close();
        server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.method === "POST" ? await readJson(req) : undefined);
    } catch (error) {
      if (res.headersSent) return res.end();
      const status = error.status ?? 500;
      if (status === 500) console.error(error);
      send(res, status, { error: status === 500 ? "Something went wrong" : error.message });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = Number(process.env.PORT ?? 8787);
  createServer().listen(port, () => {
    console.log(`SiteAgent is running on http://localhost:${port}`);
  });
}
