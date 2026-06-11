/**
 * GET /api/screener?sector=Information%20Technology&offset=0&limit=5
 *
 * Returns raw fundamentals (price, EPS, growth) for a slice of the
 * sector's tickers. The Graham valuation itself is computed CLIENT-side
 * (lib/graham.js) so the user can change the AAA-yield input and see
 * valuations update instantly without re-hitting the data provider.
 *
 * DESIGN CONSTRAINTS THIS CODE WORKS AROUND
 * -----------------------------------------
 * 1. Finnhub free tier: 60 calls/minute. Each ticker costs 2 calls
 *    (quote + metrics), so the client requests small batches and paces
 *    itself. A 429 from Finnhub is retried once, then surfaced per-row
 *    so one rate-limit never kills the whole table.
 * 2. Vercel Hobby functions time out at ~10s, so batches are capped at
 *    8 tickers per invocation.
 * 3. Serverless instances are ephemeral: the in-memory cache below
 *    speeds up repeat queries while an instance is warm, but is not
 *    shared across instances. That's an acceptable trade-off for a
 *    free-tier personal tool (no database to maintain).
 */
import sp500 from "../../data/sp500.json";

const FINNHUB = "https://finnhub.io/api/v1";
const MAX_BATCH = 8;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h — fundamentals barely move intraday

// Module-level cache: survives between requests on a warm instance.
const cache = new Map(); // symbol -> { at: epochMs, row: {...} }

/** Try several possible Finnhub metric field names — the exact key
 *  varies by company/data availability, so we never trust one name. */
function pick(obj, names) {
  if (!obj) return null;
  for (const n of names) {
    const v = obj[n];
    if (typeof v === "number" && !Number.isNaN(v)) return v;
  }
  return null;
}

async function finnhub(path, params, key) {
  const url = `${FINNHUB}${path}?${new URLSearchParams({ ...params, token: key })}`;
  let res = await fetch(url);
  if (res.status === 429) {
    // One polite retry; if still limited, caller marks the row.
    await new Promise((r) => setTimeout(r, 1500));
    res = await fetch(url);
  }
  if (res.status === 429) throw Object.assign(new Error("RATE_LIMITED"), { code: 429 });
  if (res.status === 401 || res.status === 403)
    throw Object.assign(new Error("BAD_API_KEY"), { code: 401 });
  if (!res.ok) throw new Error(`Finnhub ${res.status} on ${path}`);
  return res.json();
}

async function fetchTicker(t, key) {
  const hit = cache.get(t.symbol);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.row;

  // Quote and metrics are independent → fetch in parallel (halves latency).
  const [quote, metricsRes] = await Promise.all([
    finnhub("/quote", { symbol: t.symbol }, key),
    finnhub("/stock/metric", { symbol: t.symbol, metricType: "all" }, key),
  ]);

  const m = metricsRes?.metric || {};
  const row = {
    symbol: t.symbol,
    name: t.name,
    price: typeof quote?.c === "number" && quote.c > 0 ? quote.c : null,
    // EPS (TTM): field name varies by listing — try the known variants.
    eps: pick(m, ["epsTTM", "epsBasicExclExtraItemsTTM", "epsInclExtraItemsTTM", "epsNormalizedAnnual"]),
    // Growth: prefer the longest history available (Graham wants a
    // 7–10yr view; 5yr EPS growth is the closest free proxy).
    growthPct: pick(m, ["epsGrowth5Y", "epsGrowth3Y", "epsGrowthTTMYoy"]),
    error: null,
  };

  cache.set(t.symbol, { at: Date.now(), row });
  return row;
}

export default async function handler(req, res) {
  const key = process.env.FINNHUB_API_KEY;
  if (!key) {
    return res.status(500).json({
      error:
        "FINNHUB_API_KEY is not set. Add it in Vercel → Project → Settings → Environment Variables (or .env.local for local dev).",
    });
  }

  const { sector, symbols, offset = "0", limit = "5" } = req.query;

  // Two modes: scan a sector slice, or retry specific symbols.
  let slice, total, off, lim;
  if (symbols) {
    const wanted = String(symbols).split(",").slice(0, MAX_BATCH);
    slice = sp500.filter((t) => wanted.includes(t.symbol));
    if (!slice.length) return res.status(400).json({ error: "No matching symbols" });
    total = slice.length;
    off = 0;
  } else {
    const tickers = sp500.filter((t) => t.sector === sector);
    if (!tickers.length) {
      return res.status(400).json({ error: `Unknown sector: ${sector}` });
    }
    off = Math.max(parseInt(offset, 10) || 0, 0);
    lim = Math.min(Math.max(parseInt(limit, 10) || 5, 1), MAX_BATCH);
    slice = tickers.slice(off, off + lim);
    total = tickers.length;
  }

  try {
    // settled, not all(): one bad ticker must not sink the batch.
    const settled = await Promise.allSettled(slice.map((t) => fetchTicker(t, key)));

    const rows = settled.map((r, i) => {
      if (r.status === "fulfilled") return r.value;
      const code = r.reason?.code;
      if (code === 401) {
        // Surface key problems loudly — silent empty tables waste hours.
        throw Object.assign(new Error("Finnhub rejected the API key. Check FINNHUB_API_KEY."), { fatal: true });
      }
      return {
        symbol: slice[i].symbol,
        name: slice[i].name,
        price: null,
        eps: null,
        growthPct: null,
        error: code === 429 ? "Rate limited — use Retry failed" : "Data unavailable",
      };
    });

    res.status(200).json({
      rows,
      total,
      nextOffset: symbols ? null : off + slice.length < total ? off + slice.length : null,
    });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
