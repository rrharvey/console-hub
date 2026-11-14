// api/get-credits -> { orbCreditsInCents, expiringCredits: [{ balanceCents, expiresAt }], orbInvoiceDebt }
// orbCreditsInCents is the whole balance; expiringCredits lists the parts that expire.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ credits: c }, { money }) {
  if (c == null || c.orbCreditsInCents == null) return null;
  const detail = [];
  for (const e of c.expiringCredits || []) {
    const date = e.expiresAt ? String(e.expiresAt).slice(0, 10) : "?";
    detail.push(`${money(Number(e.balanceCents) / 100)} expires ${date}`);
  }
  // orbInvoiceDebt's unit isn't known (only 0 seen), so flag it without an amount.
  if (Number(c.orbInvoiceDebt) > 0) detail.push("Unpaid invoices on the account");
  return { value: money(Number(c.orbCreditsInCents) / 100), detail: detail.join("\n") || undefined };
}
