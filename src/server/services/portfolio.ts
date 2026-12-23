import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { holdings, lots, portfolioMeta } from "@/server/db/schema";
import { findFxRate, fxRateOn } from "@/server/market/fx";
import { fetchCloseOn, fetchFundamentals, fetchQuote, fetchYearStart } from "@/server/market/yahoo";
import type { HistoryRange } from "@/server/market/types";
import { compute, type Holding } from "@stocktracker/shared";
import { costInPounds, priceAt, pricesInPounds, startOf } from "./series";
import { ownedOverTime, unitsLeft } from "./timeline";

// ─── Cash and realised gain ──────────────────────────────────────────────────

/**
 * Moves the running totals by an amount. The sum happens inside the database, so two trades
 * saved at the same moment can't overwrite each other. (It isn't an upsert because databases
 * made before migration 0012 have no unique index on user_id.)
 */
export function cashStatements(userId: string, cash: number, realised: number) {
  return [
    db.run(
      sql`INSERT INTO portfolio_meta (user_id, cash_gbp, realised_gl)
          SELECT ${userId}, 0, 0
          WHERE NOT EXISTS (SELECT 1 FROM portfolio_meta WHERE user_id = ${userId})`,
    ),
    db
      .update(portfolioMeta)
      .set({
        cashGBP: sql`${portfolioMeta.cashGBP} + ${cash}`,
        realisedGL: sql`${portfolioMeta.realisedGL} + ${realised}`,
      })
      .where(eq(portfolioMeta.userId, userId)),
  ] as const;
}

// ─── adjustCash helper ────────────────────────────────────────────────────────

export async function adjustCash(userId: string, delta: number, realised = 0) {
  if (!isFinite(delta) || !isFinite(realised) || (delta === 0 && realised === 0)) return;
  const [first, second] = cashStatements(userId, delta, realised);
  await db.batch([first, second]);
}

// ─── getPortfolio ─────────────────────────────────────────────────────────────

async function loadPortfolio(userId: string) {
  const [holdingRows, lotRows, [meta]] = await Promise.all([
    db.select().from(holdings).where(eq(holdings.userId, userId)),
    db.select().from(lots).where(eq(lots.userId, userId)).orderBy(asc(lots.dateBought)),
    db.select().from(portfolioMeta).where(eq(portfolioMeta.userId, userId)).limit(1),
  ]);
  const lotsByTicker = new Map<string, typeof lotRows>();
  for (const l of lotRows) {
    const same = lotsByTicker.get(l.ticker);
    if (same) same.push(l);
    else lotsByTicker.set(l.ticker, [l]);
  }
  return {
    held: holdingRows
      .map((h) => ({ ...h, lots: lotsByTicker.get(h.ticker) ?? [] }))
      .map((h) => ({ ...h, units: h.lots.reduce((n, l) => n + l.units, 0) }))
      .filter((h) => h.units > 0),
    meta,
  };
}

export async function getPortfolio(userId: string) {
  const { held, meta } = await loadPortfolio(userId);

  const enriched = await Promise.all(
    held.map(async (h) => {
      const avgBuyP = h.lots.reduce((s, l) => s + l.buyPrice * l.units, 0) / h.units;
      const holdPeriodDays = Math.max(
        0,
        Math.floor((Date.now() - startOf(h.lots[0].dateBought)) / 86_400_000),
      );

      const [quote, fund, yearStart] = await Promise.all([
        fetchQuote(h.ticker).catch(() => null),
        fetchFundamentals(h.ticker).catch(() => null),
        fetchYearStart(h.ticker).catch(() => null),
      ]);
      const ytdPct = quote && yearStart ? (quote.lastPrice / yearStart - 1) * 100 : 0;

      const currency = quote?.currency ?? h.currency;
      if (currency !== h.currency) {
        // Saved while prices were unavailable, so it was only a guess.
        await db
          .update(holdings)
          .set({ currency })
          .where(and(eq(holdings.userId, userId), eq(holdings.ticker, h.ticker)));
      }
      const [rate, costs] = await Promise.all([
        findFxRate(currency),
        Promise.all(h.lots.map((l) => costInPounds(l, currency))),
      ]);
      const tradingDay = quote?.marketTime.slice(0, 10) ?? "";

      // Prefer the live Yahoo name (full, up-to-date) over the stored name,
      // which may be a bare ticker or a truncated broker-CSV name. Fall back
      // to the DB name only when the quote lookup is unavailable.
      const liveName = quote?.name && quote.name !== h.ticker ? quote.name : h.name;

      return {
        ticker: h.ticker,
        name: liveName,
        bucket: h.bucket,
        sector:
          (h.sector !== "EQUITY" ? h.sector : "") ||
          (fund?.sector !== "EQUITY" ? (fund?.sector ?? "") : "") ||
          "",
        units: h.units,
        avgBuyP,
        paidGBP: costs.reduce((a, b) => a + b, 0),
        prevValueGBP:
          quote && rate
            ? h.lots.reduce(
                (sum, l) =>
                  sum +
                  l.units *
                    rate *
                    (l.dateBought >= tradingDay ? l.buyPrice : quote.prevClose || quote.lastPrice),
                0,
              )
            : 0,
        currency,
        fxToGBP: rate ?? 0,
        lastPrice: quote?.lastPrice ?? 0,
        prevClose: quote?.prevClose ?? 0,
        dayLow: quote?.dayLow ?? 0,
        dayHigh: quote?.dayHigh ?? 0,
        yearLow: quote?.yearLow ?? 0,
        yearHigh: quote?.yearHigh ?? 0,
        volume: quote?.volume ?? 0,
        avgVol3m: quote?.avgVol3m ?? 0,
        marketTime: quote?.marketTime ?? "",
        targetP: fund?.targetP ?? 0,
        allocTarget: h.allocTarget,
        holdPeriodDays,
        spark: quote?.spark ?? [],
        pe: fund?.pe,
        forwardPe: fund?.forwardPe,
        eps: fund?.eps,
        forwardEps: fund?.forwardEps,
        pegRatio: fund?.pegRatio,
        priceToBook: fund?.priceToBook,
        mktCap: fund?.mktCap,
        evEbitda: fund?.evEbitda,
        divYield: fund?.divYield,
        divRateAnnual: fund?.divRateAnnual,
        exDivDate: fund?.exDivDate,
        divPayDate: fund?.divPayDate,
        payoutRatio: fund?.payoutRatio,
        fiveYearAvgDivYield: fund?.fiveYearAvgDivYield,
        beta: fund?.beta,
        revenueGrowth: fund?.revenueGrowth,
        earningsGrowth: fund?.earningsGrowth,
        grossMargin: fund?.grossMargin,
        operatingMargin: fund?.operatingMargin,
        profitMargin: fund?.profitMargin,
        fcfYield: fund?.fcfYield,
        netDebtEbitda: fund?.netDebtEbitda,
        debtToEquity: fund?.debtToEquity,
        currentRatio: fund?.currentRatio,
        roe: fund?.roe,
        analyst: fund?.analyst,
        thesis: h.thesis || undefined,
        bearCase: h.bearCase || undefined,
        realisedGL: null,
        ytdPct,
      } satisfies Holding;
    }),
  );

  return {
    holdings: enriched,
    cashGBP: meta?.cashGBP ?? 0,
    realisedGL: meta?.realisedGL ?? 0,
  };
}

// ─── getPortfolioHistory ─────────────────────────────────────────────────────

const DAY = 86_400_000;
const RANGE_DAYS: Record<string, number> = { "1D": 4, "5D": 10, "15D": 25, "1M": 40, "6M": 200 };
const startOfRange = (range: string) =>
  range === "All" || range === "5Y" ? 0 : Date.now() - (RANGE_DAYS[range] ?? 380) * DAY;

/**
 * What the shares owned on each day were worth and had cost, including ones sold since. Leaves
 * out cash.
 */
export async function getPortfolioHistory(userId: string, range: string) {
  const { held } = await loadPortfolio(userId);
  if (!held.length) return [];
  const owned = await ownedOverTime(userId, held, startOfRange(range));

  const series = await Promise.all(
    owned.map(async (h) => {
      const [points, quote, rate] = await Promise.all([
        pricesInPounds(h.ticker, h.currency, range as HistoryRange),
        fetchQuote(h.ticker).catch(() => null),
        findFxRate(h.currency),
      ]);
      const now = quote && rate ? quote.lastPrice * rate : (points.at(-1)?.close ?? 0);
      const units = held.find((x) => x.ticker === h.ticker)?.units ?? 0;
      return {
        // Without a past, a flat line is better than appearing out of nowhere at the end.
        points: points.length ? points : now ? [{ ts: 0, close: now }] : [],
        now,
        asOf: quote && units ? Date.parse(quote.marketTime) : 0,
        units,
        purchases: await Promise.all(
          h.purchases.map(async (p) => ({ ...p, unitCost: (await p.costGBP()) / p.units })),
        ),
      };
    }),
  );
  const live = series.filter((s) => s.points.length > 0);
  if (!live.some((s) => s.units)) return [];

  const first = Math.min(...live.flatMap((s) => s.purchases.map((p) => p.at)));
  const times = [...new Set(live.flatMap((s) => s.points.map((p) => p.ts)))]
    .filter((ts) => ts >= first)
    .sort((a, b) => a - b);

  const costOn = (ts: number) =>
    live.reduce(
      (sum, s) => sum + s.purchases.reduce((n, p) => n + unitsLeft(p, ts) * p.unitCost, 0),
      0,
    );
  const history = times.map((ts) => ({
    ts,
    cost: costOn(ts),
    value: live.reduce((sum, s) => {
      const units = s.purchases.reduce((n, p) => n + unitsLeft(p, ts), 0);
      return units > 1e-9 ? sum + units * priceAt(s.points, ts) : sum;
    }, 0),
  }));

  // Finish on the price shown everywhere else.
  const value = live.reduce((sum, s) => sum + s.now * s.units, 0);
  const ts = Math.max(...live.map((s) => s.asOf), history.at(-1)?.ts ?? 0);
  if (value > 0) {
    if (history.at(-1)?.ts === ts) history.pop();
    history.push({ ts, value, cost: costOn(Date.now()) });
  }
  return history;
}

// ─── getPortfolioReturns ─────────────────────────────────────────────────────

export type ReturnPeriod = "1W" | "1M" | "6M" | "1Y" | "3Y";

export const RETURN_PERIODS = ["1W", "1M", "6M", "1Y", "3Y"] as const;

const PERIOD_DAYS: Record<ReturnPeriod, number> = {
  "1W": 7,
  "1M": 30,
  "6M": 182,
  "1Y": 365,
  "3Y": 1095,
};

// How far either side of a period's cut-off we still accept a price bar as the
// anchor. Daily bars only need to bridge weekends and holidays; the 3Y anchor
// comes out of the weekly 5Y series, so it needs a wider window.
const PERIOD_TOLERANCE_DAYS: Record<ReturnPeriod, number> = {
  "1W": 5,
  "1M": 7,
  "6M": 7,
  "1Y": 7,
  "3Y": 14,
};

export interface PeriodReturn {
  period: ReturnPeriod;
  pct: number;
  gbp: number;
  /** Holdings whose price history reaches back past this period's cut-off. */
  covered: number;
  /** Holdings currently held with a non-zero unit count. */
  total: number;
}

/**
 * Market return of the portfolio as it is composed *today*, measured over each
 * trailing window: current units priced at the window's start versus their
 * latest close. Cash is excluded — it does not move with the market.
 *
 * A holding whose price history does not reach a window's cut-off (a recent
 * listing, say) is left out of that window only, which is what `covered`
 * reports so the UI can flag a partial figure.
 */
export async function getPortfolioReturns(userId: string): Promise<PeriodReturn[]> {
  const { held } = await loadPortfolio(userId);

  const series = await Promise.all(
    held.map(async (h) => {
      // Daily for the last year, weekly for the four before it.
      const [recent, long, quote, rate] = await Promise.all([
        pricesInPounds(h.ticker, h.currency, "1Y"),
        pricesInPounds(h.ticker, h.currency, "5Y"),
        fetchQuote(h.ticker).catch(() => null),
        findFxRate(h.currency),
      ]);
      const dailyFrom = recent[0]?.ts ?? Infinity;
      return {
        units: h.units,
        points: [...long.filter((p) => p.ts < dailyFrom), ...recent],
        now: quote && rate ? quote.lastPrice * rate : (recent.at(-1)?.close ?? 0),
      };
    }),
  );

  // Goes by date, so the figure doesn't depend on what time of day someone looks.
  const endOfToday = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000 - 1;

  return RETURN_PERIODS.map((period) => {
    const cutoff = endOfToday - PERIOD_DAYS[period] * 86_400_000;
    const tolerance = PERIOD_TOLERANCE_DAYS[period] * 86_400_000;

    let then = 0;
    let latest = 0;
    let covered = 0;

    for (const { points, units, now: price } of series) {
      if (points.length < 2 || points[0].ts > cutoff + tolerance) continue;
      then += priceAt(points, cutoff) * units;
      latest += price * units;
      covered++;
    }

    if (covered === 0 || then <= 0) {
      return { period, pct: 0, gbp: 0, covered: 0, total: series.length };
    }
    return {
      period,
      pct: (latest / then - 1) * 100,
      gbp: latest - then,
      covered,
      total: series.length,
    };
  });
}

// ─── getBenchmarkHistory ─────────────────────────────────────────────────────

/**
 * What the same money would be worth if it had gone into an index on the same days. Selling half
 * of a purchase takes out half of what it would have bought in the index.
 */
export async function getBenchmarkHistory(userId: string, ticker: string, range: string) {
  const { held } = await loadPortfolio(userId);
  if (!held.length) return [];
  const index = await fetchQuote(ticker).catch(() => null);
  if (!index) return [];
  const since = startOfRange(range);
  const owned = await ownedOverTime(userId, held, since);
  const purchases = owned
    .flatMap((o) => o.purchases)
    .filter((p) => unitsLeft(p, Math.max(since, p.at)) > 1e-9 || unitsLeft(p, Date.now()) > 1e-9);

  const [points, bought] = await Promise.all([
    pricesInPounds(ticker, index.currency, range as HistoryRange),
    Promise.all(
      purchases.map(async (p) => {
        const date = new Date(p.at).toISOString().slice(0, 10);
        const [cost, close, rate] = await Promise.all([
          p.costGBP(),
          fetchCloseOn(ticker, date).catch(() => null),
          fxRateOn(index.currency, date),
        ]);
        return { p, perUnit: close && rate ? cost / (close * rate) / p.units : 0 };
      }),
    ),
  ]);
  const first = Math.min(...bought.map(({ p }) => p.at));
  return points
    .filter((x) => x.ts >= first)
    .map((x) => ({
      ts: x.ts,
      value: +(
        bought.reduce((n, { p, perUnit }) => n + unitsLeft(p, x.ts) * perUnit, 0) * x.close
      ).toFixed(2),
    }));
}

// ─── saveNotes ────────────────────────────────────────────────────────────────

export async function saveNotes(
  userId: string,
  data: { ticker: string; thesis: string; bearCase: string },
) {
  await db
    .update(holdings)
    .set({ thesis: data.thesis, bearCase: data.bearCase })
    .where(and(eq(holdings.userId, userId), eq(holdings.ticker, data.ticker)));
}

// ─── getWidgetSummary ─────────────────────────────────────────────────────────

export async function getWidgetSummary(userId: string) {
  const { holdings: list, cashGBP } = await getPortfolio(userId);
  const p = compute(list, cashGBP);
  return {
    totalGBP: p.totalValue,
    dayChangeGBP: p.dayChangeGBP,
    dayChangePct: p.dayChangePct,
    lifetimeGBP: p.unrealisedGL,
    lifetimePct: p.unrealisedPct,
    asOf: new Date().toISOString(),
  };
}
