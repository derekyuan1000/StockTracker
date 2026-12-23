import { fxOverTime, fxRateOn } from "@/server/market/fx";
import type { HistoryRange } from "@/server/market/types";
import { fetchHistory } from "@/server/market/yahoo";

export type Point = { ts: number; close: number };

const DAY_MS = 86_400_000;
const WEEKLY: HistoryRange[] = ["5Y", "All"];
export const isWeekly = (range: string) => WEEKLY.includes(range as HistoryRange);

/**
 * Prices over a range in pounds, at the exchange rates of the time. Empty when Yahoo has none.
 * A weekly price is stamped with its Monday but is really the Friday close, so it's moved there.
 */
export async function pricesInPounds(
  ticker: string,
  currency: string,
  range: HistoryRange,
): Promise<Point[]> {
  const [bars, rate] = await Promise.all([
    fetchHistory(ticker, range).catch(() => []),
    fxOverTime(currency, range).catch(() => null),
  ]);
  if (!rate) return [];
  const now = Date.now();
  const shift = isWeekly(range) ? 4.8 * DAY_MS : 0;
  return bars
    .map((b) => ({ ts: Math.min(b.ts + shift, now), close: b.close * rate(b.ts) }))
    .sort((a, b) => a.ts - b.ts);
}

/** The last price at or before a moment, or the first one there is. */
export function priceAt(points: Point[], ts: number): number {
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].ts <= ts) lo = mid;
    else hi = mid - 1;
  }
  return points[lo].close;
}

type Bought = {
  units: number;
  buyPrice: number;
  dateBought: string;
  costGBP: number | null;
};

/** What a purchase cost in pounds. Works it out for ones saved before that was kept. */
export async function costInPounds(lot: Bought, currency: string): Promise<number> {
  if (lot.costGBP != null) return lot.costGBP;
  return lot.units * lot.buyPrice * ((await fxRateOn(currency, lot.dateBought)) ?? 0);
}

export const startOf = (date: string) => Date.parse(`${date}T00:00:00Z`);
