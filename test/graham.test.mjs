/**
 * Hand-verified test cases for lib/graham.js.
 * Run: npm test
 *
 * Worked example for case 1:
 *   V = 6.42 × (8.5 + 2×10) × 4.4 / 5
 *     = 6.42 × 28.5 × 0.88
 *     = 161.01 (to 2 dp)
 */
import { grahamValue, marginOfSafety, classify } from "../lib/graham.js";
import assert from "node:assert/strict";

let passed = 0;
function eq(actual, expected, label, tol = 0.01) {
  assert.ok(Math.abs(actual - expected) < tol, `${label}: got ${actual}, want ${expected}`);
  passed++;
}

// 1. Standard case
const a = grahamValue({ eps: 6.42, growthPct: 10, aaaYieldPct: 5 });
eq(a.value, 161.0136, "standard valuation");

// 2. Zero growth → base P/E only: 3 × 8.5 × 4.4/5 = 22.44
const b = grahamValue({ eps: 3, growthPct: 0, aaaYieldPct: 5 });
eq(b.value, 22.44, "zero growth");

// 3. Negative EPS → no value, flagged
const c = grahamValue({ eps: -1.5, growthPct: 12, aaaYieldPct: 5 });
assert.equal(c.value, null, "negative EPS returns null");
assert.ok(c.flags.includes("NEGATIVE_EPS"), "negative EPS flagged");
passed += 2;

// 4. Growth above cap is clamped to 20: 2 × (8.5+40) × 4.4/5 = 85.36
const d = grahamValue({ eps: 2, growthPct: 55, aaaYieldPct: 5 });
eq(d.value, 85.36, "growth capped at 20");
assert.ok(d.flags.includes("GROWTH_CAPPED"), "cap flagged");
passed++;

// 5. Missing growth → assumed 0, flagged
const e = grahamValue({ eps: 4, growthPct: null, aaaYieldPct: 5 });
eq(e.value, 4 * 8.5 * 0.88, "missing growth assumes 0");
assert.ok(e.flags.includes("NO_GROWTH_DATA"), "missing growth flagged");
passed++;

// 6. Yield floor: Y=0 must not divide by zero (floored to 1)
const f = grahamValue({ eps: 1, growthPct: 0, aaaYieldPct: 0 });
eq(f.value, 8.5 * 4.4, "yield floored at 1%");

// 7. Margin of safety: value 150, price 100 → (150-100)/150 = 0.3333
eq(marginOfSafety(150, 100), 1 / 3, "margin of safety");
assert.equal(marginOfSafety(null, 100), null, "MoS null-safe");
passed++;

// 8. Classification thresholds
assert.equal(classify(0.34).key, "under", "≥33% → under");
assert.equal(classify(0.1).key, "near", "0–33% → near");
assert.equal(classify(-0.2).key, "over", "<0 → over");
assert.equal(classify(null).key, "na", "null → na");
passed += 4;

console.log(`All ${passed} assertions passed ✓`);
