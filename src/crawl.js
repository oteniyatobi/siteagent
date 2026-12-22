import { chromium } from "playwright";
import { assertPublicUrl } from "./safety.js";

const NOT_A_PAGE = /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|zip|rar|mp4|mov|webm|mp3|wav|docx?|xlsx?|pptx?|css|js|mjs|json|xml|txt|rss)$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  try {
    return await chromium.launch({ channel: "chrome" });
  } catch {
    try {
      return await chromium.launch();
    } catch (error) {
      throw new Error("No browser found. Install Google Chrome, or run: npx playwright install chromium", { cause: error });
    }
  }
}

/** Runs inside the page after it has rendered, so sites built with JavaScript are read too. */
function readRenderedPage() {
  const meta = (n) => document.querySelector(`meta[name="${n}"], meta[property="${n}"]`)?.content?.trim() || "";
  return {
    title: document.title.trim(),
    description: meta("description") || meta("og:description"),
    siteName: meta("og:site_name"),
    text: document.body ? document.body.innerText : "",
    links: [...document.querySelectorAll("a[href]")].map((a) => a.href),
  };
}

function normalize(href) {
  const url = new URL(href);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
  return url.href;
}

/** Finds WhatsApp, phone and email contacts in a page's links. */
export function findContacts(links) {
  const contacts = { whatsapp: null, phone: null, email: null };
  for (const href of links) {
    let url;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (!contacts.whatsapp && /(^|\.)wa\.me$/.test(url.hostname)) contacts.whatsapp = url.pathname.replace(/\D/g, "") || null;
    if (!contacts.whatsapp && /whatsapp\.com$/.test(url.hostname)) contacts.whatsapp = url.searchParams.get("phone")?.replace(/\D/g, "") || null;
    if (!contacts.phone && url.protocol === "tel:") contacts.phone = decodeURIComponent(url.pathname).trim();
    if (!contacts.email && url.protocol === "mailto:") contacts.email = decodeURIComponent(url.pathname).split("?")[0].trim();
  }
  return contacts;
}

async function sitemapUrls(origin) {
  try {
    const res = await fetch(`${origin}/sitemap.xml`, { signal: AbortSignal.timeout(8000), redirect: "follow" });
    if (!res.ok) return [];
    const xml = await res.text();
    return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]).slice(0, 500);
  } catch {
    return [];
  }
}

/**
 * Reads a website the owner has asked us to read: follows its own links (and its sitemap)
 * and keeps each page's text. Stays on the same site.
 */
export async function crawlSite(startUrl, { maxPages = 40, allowPrivate = false, timeoutMs = 20000, concurrency = 3 } = {}) {
  let start = await assertPublicUrl(startUrl, { allowPrivate });
  // Follow redirects first (for example to the site's main domain), then crawl that site.
  try {
    const res = await fetch(start.href, { redirect: "follow", signal: AbortSignal.timeout(10000) });
    res.body?.cancel();
    if (res.url && new URL(res.url).origin !== start.origin) start = await assertPublicUrl(res.url, { allowPrivate });
  } catch (error) {
    if (/private network/.test(error.message)) throw error;
  }
  const origin = start.origin;
  const queue = [];
  const seen = new Set();
  const add = (href) => {
    let url;
    try {
      url = new URL(href, origin);
    } catch {
      return;
    }
    if (url.origin !== origin || NOT_A_PAGE.test(url.pathname)) return;
    const key = normalize(url.href);
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(key);
  };
  add(start.href);
  for (const u of await sitemapUrls(origin)) add(u);

  const browser = await launch();
  const pages = [];
  const failures = [];
  const done = new Set();
  let active = 0;
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) =>
      ["image", "media", "font"].includes(route.request().resourceType()) ? route.abort() : route.continue(),
    );

    const visit = async (url) => {
      const page = await context.newPage();
      try {
        const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
        if (!res || res.status() >= 400) throw new Error(`HTTP ${res?.status() ?? "no response"}`);
        if (!/html/i.test(res.headers()["content-type"] ?? "html")) return null;
        const finalUrl = normalize(page.url());
        if (new URL(finalUrl).origin !== origin) throw new Error(`It redirects to another site (${finalUrl})`);
        if (done.has(finalUrl)) return null;
        done.add(finalUrl);
        await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
        return { url: finalUrl, ...(await page.evaluate(readRenderedPage)) };
      } finally {
        await page.close();
      }
    };

    const worker = async () => {
      for (;;) {
        if (pages.length + active >= maxPages) return;
        const url = queue.shift();
        if (!url) {
          if (active === 0) return;
          await sleep(100);
          continue;
        }
        active++;
        try {
          const page = await visit(url);
          if (page) {
            pages.push(page);
            page.links.forEach(add);
          }
        } catch (error) {
          failures.push({ url, error: error.message.split("\n")[0] });
        } finally {
          active--;
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    await browser.close();
  }
  if (!pages.length) throw new Error(`Could not read ${start.href}: ${failures[0]?.error ?? "no pages found"}`);

  const home = pages.find((p) => p.url === normalize(start.href)) ?? pages[0];
  return {
    url: start.href,
    name: home.siteName || home.title.split(/\s[|\-–—·]\s/)[0].trim() || start.hostname,
    contacts: findContacts(pages.flatMap((p) => p.links)),
    pages: pages.map(({ url, title, description, text }) => ({ url, title, description, text })),
    failures,
  };
}
