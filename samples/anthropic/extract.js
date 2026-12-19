// The credits object: { currency, balance.credits: { amount_minor, exponent }, tranches[],
// promo_tranches[] }. The manifest finds it by its keys wherever the billing page puts it:
// today in the Next.js flight rows the page renders on the server, earlier in a fetch of
// /prepaid/credits.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ credits: c }, { money }) {
  const minor = c.balance?.credits?.amount_minor;
  if (typeof minor !== "number") return null;
  const exp = c.balance.credits.exponent ?? 2;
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

/** A tranche's remaining amount, in major units. */
function remaining(/** @type {any} */ t) {
  const r = t?.remaining?.credits;
  if (r && typeof r.amount_minor === "number") return r.amount_minor / 10 ** (r.exponent ?? 2);
  return typeof t?.remaining_amount_minor_units === "number" ? t.remaining_amount_minor_units / 100 : 0;
}
