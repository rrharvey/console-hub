// GET /api/billing/balance returns { balanceCents }. The manifest loads it as the page
// itself: the console's /keys page shows the balance from a cache when it has one and
// then never fetches it, so a provider waiting for that fetch sees nothing. The keys
// capture still finds the object if the console serves it elsewhere.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ balance }, { money }) {
  const cents = balance.balanceCents;
  return typeof cents === "number" ? { value: money(cents / 100) } : null;
}
