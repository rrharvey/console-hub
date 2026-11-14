// app/credits/__data.json: the SvelteKit data behind the Credits page, which the
// dashboard renders on the server (no separate API call to read). It's in devalue form:
// { type: "data", nodes: [{ data: [...] }] }, where each node's data[0] is the root and an
// object's values are indices into data. Signed out, it's { type: "redirect", location }.
// The page node's root holds view.balance { current_balance_cents, ... } and
// view.consumedThisMonthCents; view.autorecharge { enabled, threshold_cents,
// recharge_amount_cents } is optional.
/** @param {Captures} captures @param {Helpers} helpers @returns {MetricResult | null} */
function balance({ credits }, { money }) {
  if (credits == null) return null;
  if (credits.type === "redirect") return null; // signed out
  for (const node of credits.nodes || []) {
    const data = node && node.data;
    if (!Array.isArray(data)) continue;
    // Follow an index into data. Negative numbers are devalue's markers for undefined etc.
    const at = (/** @type {any} */ i) => (typeof i === "number" && i >= 0 ? data[i] : undefined);
    const field = (/** @type {any} */ obj, /** @type {string} */ key) =>
      obj && typeof obj === "object" && !Array.isArray(obj) ? at(obj[key]) : undefined;
    const view = field(data[0], "view");
    const bal = field(view, "balance");
    const cents = field(bal, "current_balance_cents");
    if (typeof cents !== "number") continue;
    const detail = [];
    const used = field(view, "consumedThisMonthCents");
    if (typeof used === "number") detail.push(`Used this month: ${money(used / 100)}`);
    const auto = field(view, "autorecharge");
    if (field(auto, "enabled") === true) {
      const amount = field(auto, "recharge_amount_cents");
      const threshold = field(auto, "threshold_cents");
      if (typeof amount === "number" && typeof threshold === "number") {
        detail.push(`Auto-recharge: ${money(amount / 100)} below ${money(threshold / 100)}`);
      } else detail.push("Auto-recharge on");
    }
    return { value: money(cents / 100), detail: detail.join("\n") || undefined };
  }
  return null;
}
