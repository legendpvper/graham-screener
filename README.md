# Graham Ledger

S&P 500 screener that compares each company's market price against an intrinsic
value estimate from **Benjamin Graham's revised formula**, filterable by GICS
sector. Built for Vercel's free tier + Finnhub's free tier.

> **V = EPS × (8.5 + 2g) × 4.4 / Y**

⚠️ **This is a screening tool, not an oracle.** The formula's output is an
estimate built on assumptions (continued profitability, sustained growth,
8.5 as a fair no-growth P/E). A big margin of safety means *investigate*,
never *buy*. See "How to read this" inside the app.

## Setup (10 minutes)

### 1. Get a free Finnhub API key
1. Register at https://finnhub.io/register
2. Copy your API key from the dashboard
3. Free tier = 60 calls/minute — the app paces itself to stay under this

### 2. Run locally
```bash
npm install
cp .env.local.example .env.local   # then paste your key into it
npm run dev                         # http://localhost:3000
```

### 3. Deploy to Vercel
1. Push this folder to a GitHub repo
2. vercel.com → Add New Project → import the repo (defaults are fine)
3. Project → Settings → Environment Variables → add `FINNHUB_API_KEY`
4. Deploy

### 4. Verify the math (optional but recommended)
```bash
npm test   # 15 hand-verified assertions on the formula module
```

## Using it
1. Pick a sector, set **Y** to the current Moody's AAA corporate bond yield
   (look it up on FRED, series `AAA`) — changing Y recalculates instantly
2. Click **Scan sector**. A full sector takes 1–3 minutes — this is
   deliberate pacing to respect the free API limit, not a bug
3. Sort by margin of safety; green rows trade ≥33% below their Graham
   estimate (Graham's classic threshold)

## Architecture notes (the "why")
- **API key stays server-side**: the browser only ever talks to
  `/api/screener`; the key lives in a Vercel env var, never in client JS
- **Valuation computed client-side**: the API returns raw EPS/growth so
  tweaking the AAA yield re-values everything with zero extra API calls
- **Batches of 5, 11s apart**: 5 tickers × 2 calls = 10 calls per batch,
  ≈54 calls/min — under Finnhub's 60. Vercel Hobby functions also time
  out at ~10s, so big batches aren't possible anyway
- **Per-row failure isolation**: one rate-limited ticker becomes a
  "Retry failed" row instead of killing the whole scan
- **Defensive guards in the formula**: negative EPS → no value (not a
  garbage negative number); growth capped at 20% and flagged; yield
  floored at 1% to prevent division blow-ups

## Known limitations
- S&P 500 constituent list is a static snapshot (`data/sp500.json`) —
  regenerate occasionally as the index changes
- Finnhub free-tier fundamentals can be missing or stale for some
  tickers; rows are flagged rather than silently dropped
- The in-memory cache resets whenever Vercel recycles the serverless
  instance — repeat scans within a few minutes are fast, later ones refetch
- Graham's formula structurally favors mature, profitable, steady-growth
  companies; it is meaningless for unprofitable or hyper-growth names

## Disclaimer
Educational tool. Not financial advice. Data may be delayed, incomplete,
or wrong. Verify everything independently before risking money.
