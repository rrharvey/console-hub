// The billing page renders the prepaid credits on the server, inlined as Next.js flight
// rows (recorded at the page's URL as an array of rows); one row is
// { ok, value: { amount, currency, balance.credits: { amount_minor, exponent },
// tranches[], promo_tranches[] } }. Older consoles fetched the same object from
// /prepaid/credits, so a plain object is read too.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ credits }, { money }) {
  const c = Array.isArray(credits) ? creditsRow(credits) : credits;
  if (!c) return null;
  const minor = c.balance?.credits?.amount_minor ?? c.amount;
  const exp = c.balance?.credits?.exponent ?? 2;
  if (minor == null) return null;
  const currency = c.currency || "USD";
  const value = money(minor / 10 ** exp, currency);
  // Purchased credit ("Credit balance" on the page) and promotional credit, in responses
  // that list promotional credit separately.
  if (!Array.isArray(c.promo_tranches)) return { value };
  const sum = (/** @type {any[]} */ list) => list.reduce((n, t) => n + remaining(t), 0);
  const detail = [`Purchased: ${money(sum(c.tranches || []), currency)}`];
  const promo = sum(c.promo_tranches);
  if (promo) detail.push(`Promotional: ${money(promo, currency)}`);
  return { value, detail: detail.join("\n") };
}

/** The row whose value looks like the credits object. Row ids change per build. */
function creditsRow(/** @type {any[]} */ rows) {
  for (const row of rows) {
    const v = row && row.value;
    if (v && typeof v === "object" && v.balance && "tranches" in v) return v;
  }
  return null;
}

/** A tranche's remaining amount, in major units. */
function remaining(/** @type {any} */ t) {
  const r = t?.remaining?.credits;
  if (r && typeof r.amount_minor === "number") return r.amount_minor / 10 ** (r.exponent ?? 2);
  return typeof t?.remaining_amount_minor_units === "number" ? t.remaining_amount_minor_units / 100 : 0;
}
