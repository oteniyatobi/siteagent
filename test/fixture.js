import { createServer } from "node:http";

const page = (title, body, extra = "") =>
  `<!doctype html><html><head><title>${title}</title><meta name="description" content="${title} at Kigali Kicks">${extra}</head><body>
  <nav><a href="/">Home</a> <a href="/products">Products</a> <a href="/contact">Contact</a> <a href="/app">Size guide</a>
  <a href="https://elsewhere.example/">Partner</a> <a href="/catalogue.pdf">Catalogue</a></nav>${body}
  <footer>Kigali Kicks, KN 4 Ave, Kigali</footer></body></html>`;

const pages = {
  "/": () => page("Kigali Kicks | Sneakers in Kigali", "<main><h1>Kigali Kicks</h1><p>New and used sneakers, delivered across Kigali.</p></main>"),
  "/products": () =>
    page("Products | Kigali Kicks", `<main><h1>Products</h1>
    <p>Red running sneakers, size 40 to 45, price 45,000 RWF.</p>
    <p>White canvas shoes, size 38 to 44, price 25,000 RWF.</p></main>`),
  "/contact": () =>
    page("Contact | Kigali Kicks", `<main><h1>Contact</h1><p>Open Monday to Saturday, 9am to 7pm.</p>
    <a href="https://wa.me/250788123456">WhatsApp us</a> <a href="tel:+250788123456">Call</a></main>`),
  // Text that only exists after JavaScript runs, like many modern sites.
  "/app": () =>
    page("Size guide | Kigali Kicks", `<main id="root"></main><script>
    setTimeout(() => { document.getElementById("root").innerHTML = "<h1>Size guide</h1><p>EU 42 is about UK 8.</p>"; }, 150);
    </script>`),
  "/widget-test": () => page("Widget test", "<main><h1>Test page</h1></main>", "<!--WIDGET-->"),
};

export async function startFixture({ widget = "" } = {}) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const render = pages[url.pathname];
    if (!render) {
      res.writeHead(404, { "content-type": "text/html" });
      return res.end("Not found");
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(render().replace("<!--WIDGET-->", widget));
  });
  return listen(server);
}

export async function listen(server) {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) };
}

/** A crawl result like crawlSite returns, so server tests need no browser. */
export const fakeCrawl = {
  url: "https://kigalikicks.example/",
  name: "Kigali Kicks",
  contacts: { whatsapp: "250788123456", phone: "+250788123456", email: null },
  failures: [],
  pages: [
    { url: "https://kigalikicks.example/", title: "Kigali Kicks", description: "", text: "Kigali Kicks\nNew and used sneakers, delivered across Kigali." },
    {
      url: "https://kigalikicks.example/products",
      title: "Products",
      description: "",
      text: "Products\nRed running sneakers, size 40 to 45, price 45,000 RWF.\nWhite canvas shoes, size 38 to 44, price 25,000 RWF.",
    },
    { url: "https://kigalikicks.example/contact", title: "Contact", description: "", text: "Contact\nOpen Monday to Saturday, 9am to 7pm." },
  ],
};
