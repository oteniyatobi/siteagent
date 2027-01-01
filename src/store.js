import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const STOP = new Set(
  ("the a an and or of to in on for with is are was were be been it its this that these those at by from as your you we our " +
    "us i my me what which who how do does did can could would should will have has had any some there here about into not " +
    "le la les de des du et un une est en el los las y es ").split(/\s+/),
);

export function tokenize(text) {
  const words = text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]+/g) ?? [];
  return words
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/** Splits page text into passages of about `size` characters, dropping text repeated on every page. */
export function chunkPages(pages, size = 900) {
  const chunks = [];
  const seen = new Set();
  for (const page of pages) {
    const lines = page.text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    let current = [];
    let length = 0;
    const flush = () => {
      const text = current.join("\n");
      current = [];
      length = 0;
      if (text.length < 20 || seen.has(text)) return;
      seen.add(text);
      chunks.push({ id: chunks.length, url: page.url, title: page.title, text });
    };
    for (const line of lines) {
      if (length + line.length > size && length > 0) flush();
      current.push(line.slice(0, size * 2));
      length += line.length;
    }
    flush();
  }
  return chunks;
}

/** A small keyword index (BM25). Enough for sites of a few hundred pages, with no database. */
export function buildIndex(chunks) {
  const docs = chunks.map((c) => {
    const tf = new Map();
    const tokens = [...tokenize(c.text), ...tokenize(c.title), ...tokenize(c.title)];
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { chunk: c, tf, length: tokens.length };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const avg = docs.reduce((s, d) => s + d.length, 0) / (docs.length || 1);
  return { docs, df, avg };
}

export function search(index, query, limit = 5) {
  const terms = [...new Set(tokenize(query))];
  const n = index.docs.length;
  const scored = [];
  for (const d of index.docs) {
    let score = 0;
    for (const t of terms) {
      const f = d.tf.get(t);
      if (!f) continue;
      const df = index.df.get(t);
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.length / index.avg)));
    }
    if (score > 0) scored.push({ ...d.chunk, score: Math.round(score * 1000) / 1000 });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

export const siteId = (url) =>
  new URL(url).hostname.replace(/^www\./, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 60);
export const validId = (id) => /^[a-z0-9-]{1,60}$/.test(id);

export async function saveSite(dataDir, crawl, extra = {}) {
  const id = extra.id ?? siteId(crawl.url);
  const site = {
    id,
    url: crawl.url,
    name: extra.name ?? crawl.name,
    whatsapp: extra.whatsapp ?? crawl.contacts.whatsapp,
    phone: crawl.contacts.phone,
    email: crawl.contacts.email,
    readAt: new Date().toISOString(),
    pages: crawl.pages.map(({ url, title, description }) => ({ url, title, description })),
    chunks: chunkPages(crawl.pages),
  };
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(dataDir, `${id}.json`), JSON.stringify(site));
  return site;
}

export async function loadSite(dataDir, id) {
  if (!validId(id)) return null;
  try {
    const site = JSON.parse(await readFile(join(dataDir, `${id}.json`), "utf8"));
    return { ...site, index: buildIndex(site.chunks) };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Where site files live: SITEAGENT_DATA_DIR (relative to the project folder) or "data". */
export const defaultDataDir = () =>
  resolve(dirname(fileURLToPath(import.meta.url)), "..", process.env.SITEAGENT_DATA_DIR || "data");
