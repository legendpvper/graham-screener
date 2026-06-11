import { useMemo, useRef, useState } from "react";
import Head from "next/head";
import { grahamValue, marginOfSafety, classify, FLAG_TEXT, GROWTH_CAP } from "../lib/graham";

const SECTORS = [
  "Communication Services",
  "Consumer Discretionary",
  "Consumer Staples",
  "Energy",
  "Financials",
  "Health Care",
  "Industrials",
  "Information Technology",
  "Materials",
  "Real Estate",
  "Utilities",
];

/**
 * PACING — why the scan is deliberately slow:
 * Finnhub free tier allows 60 API calls/minute and each ticker costs 2
 * calls. We request 5 tickers per batch (10 calls) and space batch
 * STARTS at least 11s apart → ~54 calls/min, safely under the limit.
 * If the server answered entirely from its cache (apiCalls === 0) we
 * skip the wait. Slow-but-complete beats fast-but-rate-limited.
 */
const BATCH = 5;
const BATCH_INTERVAL_MS = 11000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n, d = 2) =>
  n == null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export default function Home() {
  const [sector, setSector] = useState(SECTORS[7]);
  const [aaaYield, setAaaYield] = useState("5.0");
  const [rows, setRows] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(null); // {done,total}
  const [error, setError] = useState(null);
  const [sort, setSort] = useState({ col: "mos", dir: "desc" });
  const cancelRef = useRef(false);

  async function fetchBatch(params) {
    const qs = new URLSearchParams(params);
    const res = await fetch(`/api/screener?${qs}`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
    return json;
  }

  async function scan() {
    cancelRef.current = false;
    setScanning(true);
    setError(null);
    setRows([]);
    setProgress({ done: 0, total: 0 });
    try {
      let offset = 0;
      let lastStart = 0;
      while (offset !== null && !cancelRef.current) {
        // Enforce minimum spacing between batch starts (see PACING).
        const wait = lastStart + BATCH_INTERVAL_MS - Date.now();
        if (lastStart && wait > 0) await sleep(wait);
        if (cancelRef.current) break;
        lastStart = Date.now();

        const json = await fetchBatch({ sector, offset, limit: BATCH });
        setRows((prev) => [...prev, ...json.rows]);
        setProgress({ done: offset + json.rows.length, total: json.total });
        offset = json.nextOffset;
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setScanning(false);
    }
  }

  async function retryFailed() {
    const failed = rows.filter((r) => r.error).map((r) => r.symbol);
    if (!failed.length) return;
    setScanning(true);
    setError(null);
    try {
      for (let i = 0; i < failed.length && !cancelRef.current; i += BATCH) {
        if (i > 0) await sleep(BATCH_INTERVAL_MS);
        const json = await fetchBatch({ symbols: failed.slice(i, i + BATCH).join(",") });
        setRows((prev) =>
          prev.map((r) => json.rows.find((n) => n.symbol === r.symbol) || r)
        );
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setScanning(false);
    }
  }

  // Valuation is derived state, recomputed instantly when AAA yield
  // changes — no refetch needed because the API returns raw EPS/growth.
  const computed = useMemo(() => {
    const y = parseFloat(aaaYield);
    return rows.map((r) => {
      const { value, growthUsed, flags } = grahamValue({
        eps: r.eps,
        growthPct: r.growthPct,
        aaaYieldPct: y,
      });
      const mos = marginOfSafety(value, r.price);
      return { ...r, value, growthUsed, flags, mos, cls: classify(mos) };
    });
  }, [rows, aaaYield]);

  const sorted = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    const val = (r) =>
      sort.col === "mos" ? r.mos : sort.col === "price" ? r.price : r.symbol;
    return [...computed].sort((a, b) => {
      const av = val(a), bv = val(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1; // nulls always sink to the bottom
      if (bv == null) return -1;
      return av < bv ? -dir : av > bv ? dir : 0;
    });
  }, [computed, sort]);

  const failedCount = rows.filter((r) => r.error).length;
  const toggleSort = (col) =>
    setSort((s) => ({ col, dir: s.col === col && s.dir === "desc" ? "asc" : "desc" }));
  const arrow = (col) => (sort.col === col ? (sort.dir === "desc" ? " ▾" : " ▴") : "");

  return (
    <>
      <Head>
        <title>Graham Ledger — S&amp;P 500 intrinsic value screener</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>

      <header className="band">
        <div className="band-inner">
          <h1>Graham Ledger</h1>
          <p className="formula">V = EPS × (8.5 + 2g) × 4.4 / Y &nbsp;·&nbsp; S&amp;P 500, by sector</p>
        </div>
      </header>

      <section className="controls">
        <div className="field">
          <label htmlFor="sector">Sector</label>
          <select id="sector" value={sector} onChange={(e) => setSector(e.target.value)} disabled={scanning}>
            {SECTORS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="yield">AAA bond yield Y (%)</label>
          <input
            id="yield"
            type="number"
            step="0.1"
            min="1"
            max="20"
            value={aaaYield}
            onChange={(e) => setAaaYield(e.target.value)}
            style={{ width: 110 }}
          />
        </div>
        {!scanning ? (
          <button className="btn" onClick={scan}>Scan sector</button>
        ) : (
          <button className="btn ghost" onClick={() => (cancelRef.current = true)}>Stop</button>
        )}
        {failedCount > 0 && !scanning && (
          <button className="btn ghost" onClick={retryFailed}>
            Retry {failedCount} failed
          </button>
        )}
      </section>

      {progress && (
        <div className="progress">
          {scanning
            ? `Fetching ${progress.done}/${progress.total} — paced to stay under the free API limit (≈11s per 5 stocks)`
            : progress.done > 0
            ? `${progress.done}/${progress.total} loaded`
            : ""}
          <div className="track">
            <div
              className="fill"
              style={{ width: progress.total ? `${(100 * progress.done) / progress.total}%` : 0 }}
            />
          </div>
        </div>
      )}

      {error && <div className="error-banner">{error}</div>}

      {computed.length > 0 && (
        <div className="ledger-wrap">
          <table className="ledger">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort("symbol")}>Company{arrow("symbol")}</th>
                <th className="sortable" onClick={() => toggleSort("price")}>Price{arrow("price")}</th>
                <th>EPS (TTM)</th>
                <th>g used %</th>
                <th>Graham value</th>
                <th className="sortable" onClick={() => toggleSort("mos")}>Margin of safety{arrow("mos")}</th>
                <th>Reading</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.symbol}>
                  <td className="name">
                    <span className="sym">{r.symbol}</span>
                    <span className="co">{r.name}</span>
                  </td>
                  <td>{r.price == null ? "—" : `$${fmt(r.price)}`}</td>
                  <td>{fmt(r.eps)}</td>
                  <td>
                    {r.value == null ? "—" : fmt(r.growthUsed, 1)}
                    {r.flags?.includes("GROWTH_CAPPED") && <span className="t-amber" title={FLAG_TEXT.GROWTH_CAPPED}>*</span>}
                  </td>
                  <td>{r.value == null ? "—" : `$${fmt(r.value)}`}</td>
                  <td>
                    {r.mos == null ? (
                      <span className="t-dim">—</span>
                    ) : (
                      <>
                        <span className={r.mos >= 0.33 ? "t-green" : r.mos >= 0 ? "t-amber" : "t-red"}>
                          {(r.mos * 100).toFixed(0)}%
                        </span>{" "}
                        <span className="gauge" aria-hidden="true">
                          <span
                            className={`bar ${r.mos >= 0 ? "pos" : "neg"}`}
                            style={{ width: `${Math.min(Math.abs(r.mos), 1) * 50}%` }}
                          />
                        </span>
                      </>
                    )}
                  </td>
                  <td className={r.cls.key === "under" ? "t-green" : r.cls.key === "over" ? "t-red" : r.cls.key === "near" ? "t-amber" : "t-dim"}>
                    {r.error ? (
                      <span className="flagnote">{r.error}</span>
                    ) : r.flags?.includes("NEGATIVE_EPS") ? (
                      <span className="flagnote">{FLAG_TEXT.NEGATIVE_EPS}</span>
                    ) : (
                      r.cls.label
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="method">
        <details>
          <summary>How to read this (and where it breaks)</summary>
          <p>
            The Graham value is an <strong>estimate</strong>, not a fact. It assumes the company stays
            profitable, that past EPS growth continues for 7–10 years, and that 8.5 is a fair P/E for a
            no-growth business. None of those are guaranteed.
          </p>
          <ul>
            <li><strong>g</strong> uses 5-year historical EPS growth where available (3-year or YoY as fallback),
              capped at {GROWTH_CAP}% (* marks a cap) — the formula is linear in g, so optimistic growth numbers
              inflate values dramatically.</li>
            <li><strong>Y</strong> is the current Moody&apos;s AAA corporate bond yield. Look it up on FRED
              (series &quot;AAA&quot;) and type it in — valuations update instantly.</li>
            <li>Unprofitable companies show no value: the formula is undefined for negative EPS, and a screener
              that prints a number anyway would be lying to you.</li>
            <li>A large margin of safety is a reason to <em>investigate</em> a company, not to buy it. Cheap
              stocks are often cheap for a reason the formula can&apos;t see (lawsuits, dying industry, fraud).</li>
          </ul>
        </details>
      </section>

      <footer className="disclaimer">
        Educational screening tool — not financial advice. Quotes and fundamentals from Finnhub may be
        delayed or incomplete. Constituent list is a snapshot of the S&amp;P 500 and may drift as the index
        changes. Verify every number before risking money on it.
      </footer>
    </>
  );
}
