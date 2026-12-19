// Injected at document start into the hidden background "scraper" webviews only
// (never into the consoles you browse). It runs inside the provider's page, so it sees
// the same logged-in session. No provider code runs here: this records the JSON
// responses the page itself fetches (or inlines) that match the provider manifest's
// captures, and Rust polls `window.__ch.result()` and hands them to the provider's
// extract.js in the QuickJS sandbox (providers.rs).
//
// `window.__chConfig` is set by Rust: { captures, domains: [host], debug, capture }. Each
// capture is a URL regex source or { keys: [name], url?: source } (providers.rs `Capture`).
// `capture` (capture.rs) also keeps every JSON response whole, on any host.
(() => {
  if (window.__ch) return;
  const config = window.__chConfig;
  // A keys capture is only a cheap text check here: the response must contain each key
  // as a JSON string. The sandbox does the real search once the body is parsed.
  const specs = config.captures.map((c) =>
    typeof c === "string"
      ? { url: new RegExp(c), keys: [] }
      : { url: c.url == null ? null : new RegExp(c.url), keys: c.keys.map((k) => JSON.stringify(k)) });
  const ch = (window.__ch = { responses: [], debug: [], all: [], errors: [] });
  const noteError = (msg) => { if (ch.errors.length < 20) ch.errors.push(String(msg).slice(0, 300)); };
  window.addEventListener("error", (e) => noteError(e.message || e));
  window.addEventListener("unhandledrejection", (e) => noteError("rejection: " + (e.reason && e.reason.stack || e.reason)));

  const absolute = (url) => { try { return new URL(url, location.href).href; } catch { return null; } };
  // Same rule as providers::host_allowed: a listed domain or one of its subdomains.
  const allowed = (url) => {
    const host = new URL(url).hostname;
    return config.domains.some((d) => host === d || host.endsWith("." + d));
  };
  const urlMatches = (spec, url) => !spec.url || spec.url.test(url);
  // Worth reading the body of: a capture could match it.
  const mayWant = (url) => allowed(url) && specs.some((spec) => urlMatches(spec, url));
  const wanted = (url, text) =>
    allowed(url) && specs.some((spec) => urlMatches(spec, url) && spec.keys.every((k) => text.includes(k)));

  // With CONSOLEHUB_DUMP_DIR set, also keep every other JSON-ish response for the dump,
  // so a provider author can find the endpoint that carries the balance.
  const DEBUG = !!config.debug;
  const CAPTURE = !!config.capture;
  const MAX_TEXT = CAPTURE ? 5000000 : 300000;
  const SKIP_TYPES = /image|font|javascript|css|video|audio|octet-stream/i;

  function keep(rawUrl, text, contentType = "") {
    const url = absolute(rawUrl);
    if (!url || !text || text.length > MAX_TEXT) return;
    let want = false;
    try { want = wanted(url, text); } catch {}
    if (CAPTURE) {
      try {
        const body = contentType.includes("x-component") ? parseRsc(text) : JSON.parse(text);
        ch.all.push({ url, contentType, body });
        if (ch.all.length > 500) ch.all.shift();
      } catch {}
    }
    if (!want && !DEBUG) return;
    let body;
    try { body = contentType.includes("x-component") ? parseRsc(text) : JSON.parse(text); } catch {
      if (!DEBUG) return;
      body = { __raw: text.slice(0, 20000), contentType };
    }
    if (want) {
      ch.responses.push({ url, body });
      if (ch.responses.length > 30) ch.responses.shift();
    }
    if (DEBUG) {
      ch.debug.push({ url, body, size: text.length });
      if (ch.debug.length > 60) ch.debug.shift();
    }
  }
  // Next.js server responses (`text/x-component`) are lines like `1:{"ok":true,...}`.
  // Return the JSON value of each line that parses; throw if none do.
  function parseRsc(text) {
    const rows = [];
    for (const line of text.split("\n")) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      try { rows.push(JSON.parse(line.slice(i + 1))); } catch {}
    }
    if (!rows.length) throw new Error("no JSON rows");
    return rows;
  }

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      try {
        const ct = res.headers.get("content-type") || "";
        const json = ct.includes("json") || ct.includes("x-component");
        if ((json && (DEBUG || CAPTURE || mayWant(absolute(res.url)))) || (DEBUG && !SKIP_TYPES.test(ct))) {
          res.clone().text().then((t) => keep(res.url, t, ct), () => {});
        }
      } catch {}
      return res;
    };
  }
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.addEventListener("load", () => {
      try {
        const u = this.responseURL || url;
        if (this.responseType === "" || this.responseType === "text") keep(u, this.responseText, this.getResponseHeader("content-type") || "");
        else if (this.responseType === "json") keep(u, JSON.stringify(this.response));
      } catch {}
    });
    return origOpen.call(this, method, url, ...rest);
  };

  // A page that is itself JSON (e.g. a SvelteKit `__data.json` route, for consoles that
  // render their data on the server) fetches nothing, so record the document too. Re-read
  // it with fetch rather than from the DOM: each OS's webview renders JSON differently.
  if (/json/i.test(document.contentType || "") && origFetch) {
    origFetch(location.href, { credentials: "include" })
      .then((res) => res.text().then((t) => keep(res.url || location.href, t, res.headers.get("content-type") || "")))
      .catch(() => {});
  }

  // A Next.js page can render its data on the server and inline it as flight scripts,
  // `self.__next_f.push([1,"<rows>"])`, so it fetches nothing. Record those rows as a
  // response at the page's own URL, the same shape as a `text/x-component` response.
  // Read the script tags (Next empties `self.__next_f` once it hydrates), parse each push's
  // argument as JSON (never eval it), and join the string chunks before splitting into
  // rows, since a row can span pushes.
  const PUSH = /^\s*\(?self\.__next_f\b[^.]*\.push\(([\s\S]*)\)\s*;?\s*$/;
  const MAX_FLIGHT_ROW = CAPTURE ? MAX_TEXT : 50000;
  function keepFlight() {
    if (!(CAPTURE || DEBUG || mayWant(location.href))) return;
    let text = "";
    for (const s of document.scripts) {
      const m = !s.src && PUSH.exec(s.textContent);
      if (!m) continue;
      try {
        const chunk = JSON.parse(m[1]);
        if (chunk[0] === 1 && typeof chunk[1] === "string") text += chunk[1];
      } catch {}
    }
    // A page can inline a lot (a whole invoice history in one row); drop very long rows
    // so the rest stays under MAX_TEXT. Balances sit in small rows.
    text = text.split("\n").filter((row) => row.length <= MAX_FLIGHT_ROW).join("\n");
    if (text) keep(location.href, text, "text/x-component");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", keepFlight, { once: true });
  else keepFlight();

  const looksLikeLogin = () =>
    /\/(log-?in|sign-?in|auth|sso|oauth)\b/i.test(location.pathname) ||
    /^(auth|login|accounts?|sso)\./i.test(location.hostname);

  ch.result = () =>
    JSON.stringify(looksLikeLogin()
      ? { status: "login", url: location.href }
      : { status: "loaded", url: location.href, responses: ch.responses });

  // For capture.rs: cheap progress, then everything once at the end.
  ch.progress = () => JSON.stringify({ url: location.href, login: looksLikeLogin(), count: ch.all.length });
  ch.capture = () => JSON.stringify({ url: location.href, responses: ch.all });

  // Debug dump used during development (CONSOLEHUB_DUMP_DIR).
  const text = () => (document.body ? document.body.innerText : "");
  ch.dump = () =>
    JSON.stringify({
      url: location.href,
      title: document.title,
      visibility: document.visibilityState,
      text: text().slice(0, 20000),
      links: [...document.querySelectorAll("a[href]")]
        .map((a) => [a.innerText.trim().slice(0, 60), a.href])
        .filter(([t, h]) => /bill|credit|balance|usage|plan|payment|wallet|top|settings/i.test(t + h))
        .slice(0, 80),
      dialogs: [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].map((d) => d.innerText.slice(0, 5000)),
      errors: ch.errors,
      requests: performance.getEntriesByType("resource").map((r) => r.name).filter((u) => !/\.(js|css|png|svg|woff2?|jpg|ico)(\?|$)/.test(u)).slice(-60),
      matched: ch.responses.map((r) => r.url),
      captures: ch.debug.map((c) => ({ url: c.url, size: c.size, json: JSON.stringify(c.body).slice(0, 12000) })),
    });
})();
