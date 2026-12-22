// node src/add-site.js https://example.com [--max 40] [--name "Shop name"] [--whatsapp 250788000000]
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { crawlSite } from "./crawl.js";
import { saveSite } from "./store.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { max: { type: "string", default: "40" }, name: { type: "string" }, whatsapp: { type: "string" } },
});
const [url] = positionals;
if (!url) {
  console.error('Usage: node src/add-site.js <url> [--max 40] [--name "Shop name"] [--whatsapp 250788000000]');
  process.exit(1);
}

const dataDir = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const started = Date.now();
try {
  const crawl = await crawlSite(url, { maxPages: Number(values.max) });
  const site = await saveSite(dataDir, crawl, {
    name: values.name,
    whatsapp: values.whatsapp?.replace(/\D/g, ""),
  });
  const server = process.env.SITEAGENT_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8787}`;
  console.log(`Read ${site.pages.length} pages of ${site.name} in ${((Date.now() - started) / 1000).toFixed(1)}s (${site.chunks.length} passages).`);
  if (crawl.failures.length) console.log(`Could not read ${crawl.failures.length} pages, for example ${crawl.failures[0].url}: ${crawl.failures[0].error}`);
  console.log(`WhatsApp: ${site.whatsapp ? `+${site.whatsapp}` : "none found"}`);
  console.log(`\nAdd this line to the site, before </body>:\n<script src="${server}/widget.js" data-site="${site.id}" defer></script>`);
  console.log(`\nAI agents can connect at ${server}/sites/${site.id}/mcp`);
} catch (error) {
  console.error(`Failed: ${error.message}`);
  process.exitCode = 1;
}
