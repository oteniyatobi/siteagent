# SiteAgent

One script line gives any website:

- **A chat box for visitors** that answers from the site's own pages, with links, and hands over to WhatsApp.
- **A connection point for AI agents**: an MCP server and an NLWeb-style `/ask` address, so Claude, ChatGPT and other agents can ask the site questions directly.

The owner needs no technical setup. SiteAgent reads the site itself, including sites built with JavaScript.

## Try it

You need Node 20 or newer and Google Chrome.

```
npm install
node src/add-site.js https://your-site.com
npm start
```

`add-site` reads the site (up to 40 pages) and prints the line to paste before `</body>`:

```html
<script src="http://localhost:8787/widget.js" data-site="your-site-com" defer></script>
```

Options: `data-color="#0a7"`, `data-title="Ask us"`, `data-position="left"` (when something already sits bottom right).

## Written answers need Claude

Without AI, visitors get the best matching passage and link. For written answers, give the server Claude access before `npm start`:

```
ant auth login        # then set SITEAGENT_AI=on
# or set ANTHROPIC_API_KEY
```

It uses Claude Opus 5.5 at low effort. Small sites (up to about 60,000 characters) are sent whole and cached, so Claude understands meaning, not only matching words. Bigger sites send only the best matching passages. Each question costs money, so the server limits each visitor to 30 requests a minute.

## Put it online (Render, free plan)

The online server only answers questions. Reading a site needs a browser, so that stays on your own computer:

1. Read the site into the `sites/` folder: `SITEAGENT_DATA_DIR=sites SITEAGENT_PUBLIC_URL=https://<your-app>.onrender.com node src/add-site.js https://their-site.com`
2. Commit `sites/<id>.json` and merge it. Render redeploys on its own.
3. First time only: on render.com choose **New → Blueprint**, pick this repo, and Render reads `render.yaml`.
4. For written answers, add `ANTHROPIC_API_KEY` under the service's **Environment** in Render. A key is needed there; `ant auth login` only works on your own computer.

On the free plan the server sleeps after 15 minutes without visitors, and the first question after that waits about a minute. The rate limit uses the last address in `X-Forwarded-For` (`SITEAGENT_IP_HEADER`). Check it against Render's real headers after the first deploy.

## For AI agents

| Address | What it does |
|---|---|
| `GET /sites/<id>` | Name, address and WhatsApp |
| `GET /sites/<id>/ask?query=...` | Ask in plain language. Add `&mode=list` for matching pages only (NLWeb style) |
| `POST /sites/<id>/ask` | `{ "query": "...", "prev": [chat history] }` |
| `/sites/<id>/mcp` | MCP server with `ask`, `search` and `about` tools |

## Known limits

- Search without AI matches words, not meaning: "opening hours" will not find "Open Monday to Saturday".
- The site's copy is a snapshot. Run `add-site` again after the site changes.
- One server keeps sites as files in `data/`. There are no owner accounts, dashboard or billing yet.
- It does not read `robots.txt`. It is meant only for sites whose owners add it.
- WebMCP (the new browser standard) is not supported yet, because it is still a draft.
