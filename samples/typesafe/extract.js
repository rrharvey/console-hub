// The console sidebar shows the balance. Loading /keys makes the page call
// GET /api/billing/balance, which returns { balanceCents }.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ balance }, { money }) {
  const cents = balance?.balanceCents;
  return typeof cents === "number" ? { value: money(cents / 100) } : null;
}
