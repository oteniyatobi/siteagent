// SiteAgent widget. Add to any page:
// <script src="https://YOUR-SERVER/widget.js" data-site="SITE-ID" defer></script>
// Optional: data-color="#0a7" data-title="Ask us" data-position="left"
(() => {
  const script = document.currentScript;
  if (!script || window.__siteagent) return;
  window.__siteagent = true;
  const server = new URL(script.src).origin;
  const siteId = script.dataset.site;
  const color = /^#[0-9a-f]{3,8}$/i.test(script.dataset.color ?? "") ? script.dataset.color : "#111827";
  const side = script.dataset.position === "left" ? "left" : "right";
  const storeKey = `siteagent:${siteId}`;
  let info = { name: document.title, whatsapp: null };
  let history = [];
  try {
    history = JSON.parse(sessionStorage.getItem(storeKey) ?? "[]");
  } catch {}

  const host = document.createElement("div");
  host.id = "siteagent";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
  .bubble { position: fixed; ${side}: 20px; bottom: 20px; z-index: 2147483000; height: 52px; padding: 0 20px;
    border: 0; border-radius: 26px; background: ${color}; color: #fff; font-size: 15px; font-weight: 600;
    cursor: pointer; box-shadow: 0 6px 20px rgba(0,0,0,.25); }
  .panel { position: fixed; ${side}: 20px; bottom: 84px; z-index: 2147483000; width: 360px; max-width: calc(100vw - 24px);
    height: 520px; max-height: calc(100vh - 110px); display: none; flex-direction: column; background: #fff; color: #111;
    border-radius: 14px; box-shadow: 0 12px 40px rgba(0,0,0,.3); overflow: hidden; }
  .panel.open { display: flex; }
  header { padding: 14px 16px; background: ${color}; color: #fff; display: flex; align-items: center; gap: 8px; }
  header strong { flex: 1; font-size: 15px; }
  header button { background: none; border: 0; color: #fff; font-size: 22px; cursor: pointer; line-height: 1; }
  .log { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; font-size: 14px; line-height: 1.45; }
  .msg { max-width: 88%; padding: 9px 12px; border-radius: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .user { align-self: flex-end; background: ${color}; color: #fff; }
  .bot { align-self: flex-start; background: #f1f2f4; }
  .bot a { color: #0645ad; }
  .sources { margin-top: 6px; font-size: 12px; }
  .sources a { display: block; }
  form { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e5e7eb; }
  input { flex: 1; padding: 10px 12px; border: 1px solid #d1d5db; border-radius: 10px; font-size: 14px; }
  form button { padding: 0 14px; border: 0; border-radius: 10px; background: ${color}; color: #fff; font-weight: 600; cursor: pointer; }
  .wa { display: none; margin: 0 10px 10px; padding: 9px; text-align: center; border-radius: 10px; background: #25d366;
    color: #fff; text-decoration: none; font-size: 14px; font-weight: 600; }
  .wa.show { display: block; }
  @media (max-width: 480px) { .panel { ${side}: 12px; bottom: 80px; height: calc(100vh - 100px); } }
</style>
<button class="bubble" aria-expanded="false" aria-controls="panel">Ask a question</button>
<div class="panel" id="panel" role="dialog" aria-label="Ask this website">
  <header><strong class="name"></strong><button class="close" aria-label="Close">×</button></header>
  <div class="log" aria-live="polite"></div>
  <a class="wa" target="_blank" rel="noopener">Chat with a person on WhatsApp</a>
  <form><input aria-label="Your question" placeholder="Type your question" maxlength="500" autocomplete="off"><button>Send</button></form>
</div>`;

  const $ = (sel) => root.querySelector(sel);
  const bubble = $(".bubble");
  const panel = $(".panel");
  const log = $(".log");
  const input = $("input");
  const form = $("form");

  // Turns plain text into text and safe links. Never uses innerHTML for replies.
  function addText(el, text) {
    for (const part of text.split(/(https?:\/\/[^\s)]+)/g)) {
      if (/^https?:\/\//.test(part)) {
        const a = document.createElement("a");
        a.href = part;
        a.textContent = part;
        a.target = "_blank";
        a.rel = "noopener";
        el.append(a);
      } else el.append(part);
    }
  }

  function addMessage(role, text, sources = []) {
    const el = document.createElement("div");
    el.className = `msg ${role === "user" ? "user" : "bot"}`;
    addText(el, text);
    if (sources.length) {
      const list = document.createElement("div");
      list.className = "sources";
      for (const s of sources.slice(0, 3)) {
        const a = document.createElement("a");
        a.href = s.url;
        a.textContent = `→ ${s.name || s.url}`;
        list.append(a);
      }
      el.append(list);
    }
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function open(state) {
    panel.classList.toggle("open", state);
    bubble.setAttribute("aria-expanded", String(state));
    if (state) input.focus();
  }

  bubble.onclick = () => open(!panel.classList.contains("open"));
  $(".close").onclick = () => open(false);
  root.addEventListener("keydown", (e) => e.key === "Escape" && open(false));

  form.onsubmit = async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    input.value = "";
    addMessage("user", query);
    const waiting = addMessage("bot", "…");
    form.querySelector("button").disabled = true;
    try {
      const res = await fetch(`${server}/sites/${encodeURIComponent(siteId)}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, prev: history }),
      });
      const data = await res.json();
      waiting.remove();
      if (!res.ok) throw new Error(data.error || "Something went wrong");
      const top = data.results[0];
      const reply =
        data.answer ??
        (top ? `Here is what I found on this site:\n\n"${top.description}…"` : "I couldn't find that on this site.");
      addMessage("bot", reply, data.results.map((r) => ({ url: r.url, name: r.name })));
      history = [...history, { role: "user", content: query }, { role: "assistant", content: reply }].slice(-6);
      sessionStorage.setItem(storeKey, JSON.stringify(history));
    } catch (error) {
      waiting.remove();
      addMessage("bot", `Sorry, I couldn't answer that. ${error.message}`);
    } finally {
      form.querySelector("button").disabled = false;
    }
  };

  fetch(`${server}/sites/${encodeURIComponent(siteId)}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data) info = data;
      $(".name").textContent = `Ask ${info.name}`;
      if (info.whatsapp) {
        $(".wa").href = `https://wa.me/${info.whatsapp}`;
        $(".wa").classList.add("show");
      }
    })
    .catch(() => ($(".name").textContent = "Ask this site"));
  $(".name").textContent = "Ask this site";
  if (script.dataset.title) bubble.textContent = script.dataset.title;
  for (const m of history) addMessage(m.role, m.content);
  if (!history.length) addMessage("bot", "Hi! Ask me anything about this website.");

  (document.body ? Promise.resolve() : new Promise((r) => addEventListener("DOMContentLoaded", r))).then(() =>
    document.body.append(host),
  );
})();
