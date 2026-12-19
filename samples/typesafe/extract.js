// The console sidebar shows the balance: the /keys page calls GET /api/billing/balance,
// which returns { balanceCents }. The manifest finds that object by its key, so the
// provider keeps working if the console serves it from another URL or inlines it.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ balance }, { money }) {
  const cents = balance.balanceCents;
  return typeof cents === "number" ? { value: money(cents / 100) } : null;
}
