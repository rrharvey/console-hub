// Evaluated first in each QuickJS sandbox (providers.rs), before the provider's extract.js.
// Returns the entry points Rust calls, so a provider can't replace them. QuickJS has no
// Intl, so `money` and `number` reproduce Intl.NumberFormat("en-US") for the cases
// providers use (checked against Node's output in providers.rs tests).
(() => {
  // Round the shortest decimal form of `n` (what String(n) prints) to `digits` places,
  // half away from zero, as Intl does: 1.005 -> "1.01" although the double is just below.
  function decimal(n, digits) {
    const [mantissa, e = "0"] = String(Math.abs(n)).split("e");
    const [whole, frac = ""] = mantissa.split(".");
    let ds = whole + frac;
    let point = whole.length + Number(e);
    if (point < 0) { ds = "0".repeat(-point) + ds; point = 0; }
    ds = ds.padEnd(point + digits + 1, "0");
    let kept = ds.slice(0, point + digits).split("");
    if (ds[point + digits] >= "5") {
      let i = kept.length - 1;
      while (i >= 0 && kept[i] === "9") kept[i--] = "0";
      if (i < 0) kept.unshift("1"); else kept[i] = String(Number(kept[i]) + 1);
    }
    kept = kept.join("");
    const cut = kept.length - digits;
    return { int: kept.slice(0, cut).replace(/^0+(?=\d)/, "") || "0", frac: kept.slice(cut) };
  }
  const group = (int) => int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const negative = (n) => n < 0 || Object.is(n, -0);

  const SYMBOLS = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "CN¥", KRW: "₩", INR: "₹",
                    CAD: "CA$", AUD: "A$", HKD: "HK$" };
  const NO_CENTS = new Set(["JPY", "KRW"]);

  function money(value, currency = "USD") {
    const cur = String(currency).toUpperCase();
    const symbol = SYMBOLS[cur] ?? `${cur} `;
    const n = Number(value);
    if (Number.isNaN(n)) return `${symbol}NaN`;
    if (!Number.isFinite(n)) return `${n < 0 ? "-" : ""}${symbol}∞`;
    const d = decimal(n, NO_CENTS.has(cur) ? 0 : 2);
    return `${negative(n) ? "-" : ""}${symbol}${group(d.int)}${d.frac ? "." + d.frac : ""}`;
  }

  // Like n.toLocaleString("en-US"): grouped, at most 3 decimals.
  function number(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(n);
    const d = decimal(n, 3);
    const frac = d.frac.replace(/0+$/, "");
    return `${negative(n) ? "-" : ""}${group(d.int)}${frac ? "." + frac : ""}`;
  }

  const helpers = Object.freeze({ money, number });

  // A capture is a URL pattern, or { keys, url? } to find data by shape (providers.rs
  // `Capture`). Return the URL pattern, or null for any URL.
  const urlPattern = (capture) => {
    const source = typeof capture === "string" ? capture : capture.url;
    return source == null ? null : new RegExp(source);
  };

  // The first object (depth first, in document order) that has every key as its own
  // property. Arrays are searched but never returned.
  const MAX_DEPTH = 64;
  function find(value, keys, depth = 0) {
    if (value === null || typeof value !== "object" || depth > MAX_DEPTH) return undefined;
    if (!Array.isArray(value) && keys.every((k) => Object.prototype.hasOwnProperty.call(value, k))) return value;
    for (const v of Array.isArray(value) ? value : Object.values(value)) {
      const found = find(v, keys, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  // Name each capture by the latest response that matches it. A URL capture gets the
  // whole body; a keys capture gets the object it found.
  function pick(metric, responses) {
    const picked = {};
    for (const [name, capture] of Object.entries(metric.captures)) {
      const re = urlPattern(capture);
      for (const r of responses) {
        if (re && !re.test(r.url)) continue;
        if (typeof capture === "string") { picked[name] = r; continue; }
        const found = find(r.body, capture.keys);
        if (found !== undefined) picked[name] = { url: r.url, body: found };
      }
    }
    return picked;
  }

  // Call the provider's function for the metric. Until there's a result, says why:
  // required captures that haven't arrived ("missing"), or it returned null ("empty").
  function call(metric, captures) {
    const missing = metric.required.filter((name) => !(name in captures));
    if (missing.length) return { status: "missing", missing };
    const out = globalThis[metric.key](captures, helpers);
    if (out == null) return { status: "empty" };
    return { status: "ok", value: out.value, detail: out.detail ?? null };
  }

  const bodies = (picked) => Object.fromEntries(Object.entries(picked).map(([name, r]) => [name, r.body]));

  function run(metricJson, responsesJson) {
    const metric = JSON.parse(metricJson);
    return JSON.stringify(call(metric, bodies(pick(metric, JSON.parse(responsesJson)))));
  }

  // For the fixture tool (cli.rs): run the function on captures wrapped in proxies that
  // record what it reads, and return each picked response cut down to those parts. Both
  // the proxied and the cut-down runs must match a plain run; if not (a proxy can change
  // what built-ins see), `same` is false and the responses are whole.
  const WHOLE = {};
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function trace(metricJson, responsesJson) {
    const metric = JSON.parse(metricJson);
    const picked = pick(metric, JSON.parse(responsesJson));
    const plain = JSON.stringify(call(metric, bodies(picked)));
    const reads = {};
    const wrap = (value, name, path) => {
      if (value === null || typeof value !== "object") return value;
      return new Proxy(value, {
        get(t, k, r) {
          const v = Reflect.get(t, k, r);
          if (typeof k !== "string" || !own(t, k)) return v;
          reads[name].push(path.concat(k));
          return wrap(v, name, path.concat(k));
        },
        has(t, k) {
          if (typeof k === "string") reads[name].push(path.concat(k));
          return Reflect.has(t, k);
        },
        // Enumerating (Object.keys, for..in, JSON.stringify) keeps the whole object.
        ownKeys(t) {
          reads[name].push(path.concat(WHOLE));
          return Reflect.ownKeys(t);
        },
      });
    };
    const proxied = {};
    for (const [name, r] of Object.entries(picked)) {
      // A keys capture's keys stay even if the function doesn't read them, so the cut-down
      // object is still found when the fixture runs.
      const capture = metric.captures[name];
      reads[name] = [[]].concat(typeof capture === "string" ? [] : capture.keys.map((k) => [k]));
      proxied[name] = wrap(r.body, name, []);
    }
    const traced = JSON.stringify(call(metric, proxied));

    const container = (v) => (Array.isArray(v) ? [] : {});
    const copyPath = (src, dst, path) => {
      for (const k of path) {
        if (k === WHOLE) {
          for (const key of Object.keys(src)) dst[key] = JSON.parse(JSON.stringify(src[key]));
          return;
        }
        if (src === null || typeof src !== "object" || !own(src, k)) return;
        if (Array.isArray(src) && k === "length") { dst.length = src.length; return; }
        const v = src[k];
        if (v === null || typeof v !== "object") { dst[k] = v; return; }
        if (!own(dst, k)) dst[k] = container(v);
        src = v;
        dst = dst[k];
      }
    };
    const pruned = {};
    for (const [name, r] of Object.entries(picked)) {
      if (r.body === null || typeof r.body !== "object") { pruned[name] = r; continue; }
      const body = container(r.body);
      for (const path of reads[name]) copyPath(r.body, body, path);
      pruned[name] = { url: r.url, body };
    }
    const same = traced === plain && JSON.stringify(call(metric, bodies(pruned))) === plain;
    const out = Object.entries(same ? pruned : picked).map(([name, r]) => ({ name, url: r.url, body: r.body }));
    return JSON.stringify({ result: JSON.parse(plain), same, responses: out });
  }

  // Load-time checks that need the JS engine: patterns compile, the function exists.
  function check(metricJson) {
    const metric = JSON.parse(metricJson);
    for (const [name, capture] of Object.entries(metric.captures)) {
      try { urlPattern(capture); } catch (e) { throw new Error(`capture "${name}": ${e.message}`); }
    }
    if (typeof globalThis[metric.key] !== "function") {
      throw new Error(`extract.js must define function ${metric.key}(captures, helpers)`);
    }
  }

  return { run, check, trace, money, number };
})()
