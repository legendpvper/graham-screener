/**
 * Benjamin Graham's revised intrinsic value formula (1974 revision):
 *
 *     V = EPS × (8.5 + 2g) × 4.4 / Y
 *
 *  EPS  trailing-twelve-month earnings per share
 *  8.5  Graham's base P/E for a company with zero growth
 *  g    expected annual EPS growth rate over the next 7–10 years (as a
 *       whole number, e.g. 10 for 10%)
 *  4.4  the average AAA corporate bond yield in 1962, when Graham
 *       published the formula (his "risk-free" anchor)
 *  Y    the CURRENT AAA corporate bond yield — this term adjusts the
 *       1962 anchor for today's interest-rate environment
 *
 * WHY THE GUARDS BELOW EXIST
 * --------------------------
 * The formula silently produces garbage outside its design envelope:
 *  - Negative EPS  → negative "value" (meaningless). We return null
 *    and a flag instead of a number a user might act on.
 *  - Extreme g     → the (8.5 + 2g) term is linear in g, so a 60%
 *    growth estimate triples the valuation. Graham intended g as a
 *    CONSERVATIVE 7–10 year estimate; analyst 5-year figures of 40%+
 *    are not sustainable. We clamp g to [0, 20] and flag the clamp so
 *    the user can see when it happened.
 *  - Y near zero   → division blow-up. We floor Y at 1%.
 */

export const GROWTH_CAP = 20; // % — conservative ceiling, flagged when applied

export function grahamValue({ eps, growthPct, aaaYieldPct }) {
  const flags = [];

  if (eps == null || Number.isNaN(eps)) {
    return { value: null, flags: ["NO_EPS"] };
  }
  if (eps <= 0) {
    // Graham's formula is undefined for unprofitable companies.
    return { value: null, flags: ["NEGATIVE_EPS"] };
  }

  let g = growthPct;
  if (g == null || Number.isNaN(g)) {
    // No growth estimate available → assume zero growth (most
    // conservative), and tell the user we did so.
    g = 0;
    flags.push("NO_GROWTH_DATA");
  }
  if (g < 0) {
    g = 0;
    flags.push("NEGATIVE_GROWTH_FLOORED");
  }
  if (g > GROWTH_CAP) {
    g = GROWTH_CAP;
    flags.push("GROWTH_CAPPED");
  }

  const y = Math.max(Number(aaaYieldPct) || 0, 1); // floor at 1% to avoid blow-up
  const value = (eps * (8.5 + 2 * g) * 4.4) / y;

  return { value, growthUsed: g, flags };
}

/**
 * Margin of safety = (V − P) / V.
 * Graham's classic rule: only buy with a margin of at least ~33%.
 * Positive  → price below estimated value
 * Negative  → price above estimated value
 */
export function marginOfSafety(value, price) {
  if (value == null || !price || price <= 0) return null;
  return (value - price) / value;
}

/**
 * Deliberately NOT labelled "BUY" / "SELL". The formula is a screen,
 * not a verdict — these labels describe the price/estimate gap only.
 */
export function classify(mos) {
  if (mos == null) return { key: "na", label: "Not valuable by this formula" };
  if (mos >= 0.33) return { key: "under", label: "Below estimate (≥33% margin)" };
  if (mos >= 0) return { key: "near", label: "Near estimate" };
  return { key: "over", label: "Above estimate" };
}

export const FLAG_TEXT = {
  NO_EPS: "No EPS data available",
  NEGATIVE_EPS: "Unprofitable (negative EPS) — Graham formula does not apply",
  NO_GROWTH_DATA: "No growth estimate found — assumed 0% (most conservative)",
  NEGATIVE_GROWTH_FLOORED: "Negative historical growth — floored to 0%",
  GROWTH_CAPPED: `Growth estimate capped at ${GROWTH_CAP}% (formula misbehaves above this)`,
};
