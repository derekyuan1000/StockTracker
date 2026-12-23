import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { holdings, lots } from "@/server/db/schema";
import { getFxRates, wholeCurrency } from "@/server/market/fx";
import { fetchFundamentals, fetchQuote } from "@/server/market/yahoo";
import { costInPounds, isWeekly, pricesInPounds, startOf } from "./series";
import type { HistoryRange } from "@/server/market/types";
import type {
  PortfolioAnalysis,
  RiskMetrics,
  DiversificationMetrics,
  AttributionMetrics,
  IncomeMetrics,
} from "@stocktracker/api-contracts";

const DAY_MS = 86_400_000;

/**
 * One closing price per calendar day, or per week. London and New York prices are stamped with
 * different times, so without this they never line up.
 */
export function byPeriod(bars: { ts: number; close: number }[], days: 1 | 7 = 1) {
  const span = days * DAY_MS;
  const periods = new Map<number, number>();
  for (const b of [...bars].sort((x, y) => x.ts - y.ts))
    // Day zero was a Thursday, so weeks here run Monday to Sunday.
    if (b.close > 0)
      periods.set(Math.floor((b.ts + (days === 7 ? 3 * DAY_MS : 0)) / span), b.close);
  return [...periods].map(([n, close]) => ({ ts: n * span, close }));
}

/** Adds series up day by day, carrying a price over the days its market was shut. */
export function sumByDay(series: { bars: { ts: number; close: number }[]; units: number }[]) {
  const live = series.filter((s) => s.bars.length > 0);
  const days = [...new Set(live.flatMap((s) => s.bars.map((b) => b.ts)))].sort((a, b) => a - b);
  const totals = days.map((ts) => ({ ts, close: 0 }));
  for (const { bars, units } of live) {
    let next = 0;
    let price = bars[0].close;
    days.forEach((ts, i) => {
      while (next < bars.length && bars[next].ts <= ts) price = bars[next++].close;
      totals[i].close += price * units;
    });
  }
  return totals;
}

function alignSeries(
  a: { ts: number; ret: number }[],
  b: { ts: number; ret: number }[],
): { ra: number; rb: number }[] {
  const bMap = new Map(b.map((x) => [x.ts, x.ret]));
  return a.filter((x) => bMap.has(x.ts)).map((x) => ({ ra: x.ret, rb: bMap.get(x.ts)! }));
}

function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stddev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

function pearson(xs: number[], ys: number[]): number {
  if (xs.length < 2) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  const num = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0);
  const den = Math.sqrt(
    xs.reduce((s, x) => s + (x - mx) ** 2, 0) * ys.reduce((s, y) => s + (y - my) ** 2, 0),
  );
  return den === 0 ? 0 : num / den;
}

function toReturns(bars: { ts: number; close: number }[]): { ts: number; ret: number }[] {
  const sorted = [...bars].sort((a, b) => a.ts - b.ts);
  const rets: { ts: number; ret: number }[] = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i - 1].close > 0) {
      rets.push({ ts: sorted[i].ts, ret: sorted[i].close / sorted[i - 1].close - 1 });
    }
  }
  return rets;
}

function maxDrawdown(prices: number[]): { pct: number; series: number[] } {
  let peak = prices[0] ?? 0;
  let maxDD = 0;
  const series: number[] = [];
  for (const p of prices) {
    if (p > peak) peak = p;
    const dd = peak > 0 ? (p / peak - 1) * 100 : 0;
    series.push(dd);
    if (dd < maxDD) maxDD = dd;
  }
  return { pct: maxDD, series };
}

const RISK_FREE = 0.04;

const sectorOf = (h: { sector: string; bucket: string }) =>
  (h.sector && h.sector !== "ETF" && h.sector !== "MUTUALFUND" ? h.sector : "") ||
  (h.bucket === "Fund" || h.sector ? "Funds" : "Other");

export async function getPortfolioAnalysis(
  userId: string,
  range: string,
  benchmark: string | null,
): Promise<PortfolioAnalysis> {
  const [holdingRows, lotRows] = await Promise.all([
    db.select().from(holdings).where(eq(holdings.userId, userId)),
    db.select().from(lots).where(eq(lots.userId, userId)),
  ]);

  if (holdingRows.length === 0) return emptyAnalysis(range, benchmark);

  const unitsByTicker = new Map<string, number>();
  const costByTicker = new Map<string, number>();
  await Promise.all(
    lotRows.map(async (l) => {
      unitsByTicker.set(l.ticker, (unitsByTicker.get(l.ticker) ?? 0) + l.units);
      const h = holdingRows.find((r) => r.ticker === l.ticker);
      const cost = await costInPounds(l, h?.currency ?? "GBp");
      costByTicker.set(l.ticker, (costByTicker.get(l.ticker) ?? 0) + cost);
    }),
  );
  const fxRates = await getFxRates(holdingRows.map((h) => h.currency));

  // Everything here is in pounds, so currency moves count as they would for the owner.
  const weekly = isWeekly(range);
  const period = weekly ? 7 : 1;
  // "All" means since the first purchase, not since each company was first listed.
  const since = range === "All" ? Math.min(...lotRows.map((l) => startOf(l.dateBought))) : 0;
  const inPounds = async (ticker: string, currency: string) =>
    byPeriod(
      (await pricesInPounds(ticker, currency, range as HistoryRange)).filter((b) => b.ts >= since),
      period,
    );

  const [histories, funds, benchBars] = await Promise.all([
    Promise.all(holdingRows.map((h) => inPounds(h.ticker, h.currency))),
    Promise.all(holdingRows.map((h) => fetchFundamentals(h.ticker).catch(() => null))),
    benchmark
      ? fetchQuote(benchmark)
          .then((q) => inPounds(benchmark, q.currency))
          .catch(() => [])
      : [],
  ]);
  const histResults = new Map(holdingRows.map((h, i) => [h.ticker, histories[i]]));
  const fundResults = new Map(holdingRows.map((h, i) => [h.ticker, funds[i]]));
  const benchReturns = toReturns(benchBars);

  // Current market value per holding (last close from history)
  const mvByTicker = new Map<string, number>();
  for (const h of holdingRows) {
    const bars = histResults.get(h.ticker) ?? [];
    const lastClose = bars.at(-1)?.close ?? 0;
    mvByTicker.set(h.ticker, lastClose * (unitsByTicker.get(h.ticker) ?? 0));
  }
  const totalMV = [...mvByTicker.values()].reduce((s, v) => s + v, 0);

  // ─── Risk ────────────────────────────────────────────────────────────────────
  const totals = sumByDay(
    holdingRows.map((h) => ({
      bars: histResults.get(h.ticker) ?? [],
      units: unitsByTicker.get(h.ticker) ?? 0,
    })),
  ).filter((t) => t.close > 0);
  const portfolioTs = totals.map((t) => t.ts);
  const portfolioPrices = totals.map((t) => t.close);
  const portfolioReturns = toReturns(totals);
  const rets = portfolioReturns.map((r) => r.ret);
  const sd = stddev(rets);
  const perYear = weekly ? 52 : 252;
  const annualizedVol = sd * Math.sqrt(perYear) * 100;
  const sharpe = sd > 0 ? ((mean(rets) - RISK_FREE / perYear) / sd) * Math.sqrt(perYear) : 0;
  const { pct: maxDD, series: ddSeries } = maxDrawdown(portfolioPrices);

  let betaVsBenchmark: number | null = null;
  if (benchmark && benchReturns.length > 0) {
    const pairs = alignSeries(portfolioReturns, benchReturns);
    if (pairs.length >= 10) {
      const ras = pairs.map((p) => p.ra);
      const rbs = pairs.map((p) => p.rb);
      const covXY = mean(ras.map((r, i) => r * rbs[i])) - mean(ras) * mean(rbs);
      const varY = stddev(rbs) ** 2;
      betaVsBenchmark = varY > 0 ? covXY / varY : null;
    }
  }

  const risk: RiskMetrics = {
    annualizedVolPct: annualizedVol,
    sharpePct: sharpe,
    maxDrawdownPct: maxDD,
    betaVsBenchmark,
    drawdownSeries: portfolioTs.map((ts, i) => ({ ts, pct: ddSeries[i] ?? 0 })),
  };

  // ─── Diversification ─────────────────────────────────────────────────────────
  const allocMap = new Map<string, number>();
  for (const [ticker, mv] of mvByTicker) {
    allocMap.set(ticker, totalMV > 0 ? (mv / totalMV) * 100 : 0);
  }

  const hhi = [...allocMap.values()].reduce((s, a) => s + (a / 100) ** 2, 0) * 10000;

  const sorted = holdingRows
    .map((h) => ({ ticker: h.ticker, name: h.name, allocPct: allocMap.get(h.ticker) ?? 0 }))
    .sort((a, b) => b.allocPct - a.allocPct);

  const sectorMap = new Map<string, number>();
  for (const h of holdingRows) {
    const label = sectorOf(h);
    sectorMap.set(label, (sectorMap.get(label) ?? 0) + (mvByTicker.get(h.ticker) ?? 0));
  }

  const currencyMap = new Map<string, number>();
  for (const h of holdingRows) {
    // Pence and pounds are one currency.
    const label = wholeCurrency(h.currency);
    currencyMap.set(label, (currencyMap.get(label) ?? 0) + (mvByTicker.get(h.ticker) ?? 0));
  }

  const bucketMap = new Map<string, number>();
  for (const h of holdingRows) {
    bucketMap.set(h.bucket, (bucketMap.get(h.bucket) ?? 0) + (mvByTicker.get(h.ticker) ?? 0));
  }

  // Correlation matrix (top 15 by MV)
  const top15 = sorted.slice(0, 15);
  let correlation: DiversificationMetrics["correlation"] = null;
  if (top15.length >= 2) {
    const retSeries = top15.map((h) => toReturns(histResults.get(h.ticker) ?? []));
    if (retSeries.filter((s) => s.length >= 10).length >= 2) {
      const matrix: number[][] = top15.map((_, i) =>
        top15.map((_, j) => {
          if (i === j) return 1;
          const sjMap = new Map(retSeries[j].map((r) => [r.ts, r.ret]));
          const aligned = retSeries[i].filter((r) => sjMap.has(r.ts));
          if (aligned.length < 5) return 0;
          return pearson(
            aligned.map((a) => a.ret),
            aligned.map((a) => sjMap.get(a.ts)!),
          );
        }),
      );
      correlation = { tickers: top15.map((h) => h.ticker), matrix };
    }
  }

  const diversification: DiversificationMetrics = {
    hhi,
    topHoldingsConcentration: sorted.slice(0, 5),
    bySector: [...sectorMap.entries()]
      .map(([label, mv]) => ({ label, pct: totalMV > 0 ? (mv / totalMV) * 100 : 0 }))
      .sort((a, b) => b.pct - a.pct),
    byCurrency: [...currencyMap.entries()].map(([label, mv]) => ({
      label,
      pct: totalMV > 0 ? (mv / totalMV) * 100 : 0,
    })),
    byBucket: [...bucketMap.entries()].map(([label, mv]) => ({
      label,
      pct: totalMV > 0 ? (mv / totalMV) * 100 : 0,
    })),
    correlation,
  };

  // ─── Attribution ─────────────────────────────────────────────────────────────
  const startValue = holdingRows.reduce(
    (sum, h) =>
      sum + (histResults.get(h.ticker)?.[0]?.close ?? 0) * (unitsByTicker.get(h.ticker) ?? 0),
    0,
  );
  const byHolding = holdingRows
    .map((h) => {
      const bars = (histResults.get(h.ticker) ?? []).sort((a, b) => a.ts - b.ts);
      const firstClose = bars[0]?.close ?? 0;
      const lastClose = bars.at(-1)?.close ?? 0;
      const periodReturnPct = firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0;
      const gained = (lastClose - firstClose) * (unitsByTicker.get(h.ticker) ?? 0);
      const contribution = startValue > 0 ? (gained / startValue) * 100 : 0;
      return { ticker: h.ticker, name: h.name, contribution, periodReturnPct };
    })
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  const sectorAttr = new Map<string, number>();
  for (const item of byHolding) {
    const label = sectorOf(holdingRows.find((r) => r.ticker === item.ticker)!);
    sectorAttr.set(label, (sectorAttr.get(label) ?? 0) + item.contribution);
  }

  const attribution: AttributionMetrics = {
    byHolding,
    bySector: [...sectorAttr.entries()]
      .map(([label, contribution]) => ({ label, contribution }))
      .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
  };

  // ─── Income ──────────────────────────────────────────────────────────────────
  const incomeByHolding = holdingRows
    .map((h) => {
      const fund = fundResults.get(h.ticker);
      const units = unitsByTicker.get(h.ticker) ?? 0;
      const annualIncomeGBP = (fund?.divRateAnnual ?? 0) * units * (fxRates[h.currency] ?? 0);
      const costGBP = costByTicker.get(h.ticker) ?? 0;
      return {
        ticker: h.ticker,
        name: h.name,
        annualIncomeGBP,
        yieldOnCostPct: costGBP > 0 ? (annualIncomeGBP / costGBP) * 100 : 0,
        exDivDate: fund?.exDivDate,
      };
    })
    .filter((x) => x.annualIncomeGBP > 0)
    .sort((a, b) => b.annualIncomeGBP - a.annualIncomeGBP);

  const projectedAnnualGBP = incomeByHolding.reduce((s, x) => s + x.annualIncomeGBP, 0);

  const income: IncomeMetrics = {
    projectedAnnualGBP,
    portfolioYieldPct: totalMV > 0 ? (projectedAnnualGBP / totalMV) * 100 : 0,
    byHolding: incomeByHolding,
  };

  return { range, benchmark, risk, diversification, attribution, income };
}

function emptyAnalysis(range: string, benchmark: string | null): PortfolioAnalysis {
  return {
    range,
    benchmark,
    risk: {
      annualizedVolPct: 0,
      sharpePct: 0,
      maxDrawdownPct: 0,
      betaVsBenchmark: null,
      drawdownSeries: [],
    },
    diversification: {
      hhi: 0,
      topHoldingsConcentration: [],
      bySector: [],
      byCurrency: [],
      byBucket: [],
      correlation: null,
    },
    attribution: { byHolding: [], bySector: [] },
    income: { projectedAnnualGBP: 0, portfolioYieldPct: 0, byHolding: [] },
  };
}
