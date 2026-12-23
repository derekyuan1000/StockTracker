export type Bucket = "Fund" | "Stock";

export interface Holding {
  ticker: string;
  name: string;
  bucket: Bucket;
  sector: string;
  units: number;
  avgBuyP: number;
  /**
   * The instrument's native currency (ISO code, or "GBp" for pence-quoted UK
   * listings). `lastPrice` and `avgBuyP` are denominated in this currency:
   * pence for "GBp", major units otherwise.
   */
  currency: string;
  /**
   * Native-currency → GBP conversion factor, stamped server-side from live FX
   * before `compute()` runs. Zero means the rate isn't known.
   */
  fxToGBP?: number;
  /** What it cost in pounds at the exchange rates of the time. */
  paidGBP?: number;
  /** Its value in pounds at the last close, or at the price paid for units bought since. */
  prevValueGBP?: number;
  lastPrice: number;
  prevClose: number;
  dayLow: number;
  dayHigh: number;
  yearLow: number;
  yearHigh: number;
  volume: number;
  avgVol3m: number;
  marketTime: string;
  targetP: number;
  allocTarget: number;
  holdPeriodDays: number;
  spark: number[];
  pe?: number;
  forwardPe?: number;
  eps?: number;
  forwardEps?: number;
  pegRatio?: number;
  priceToBook?: number;
  evEbitda?: number;
  divYield?: number;
  divRateAnnual?: number;
  exDivDate?: string;
  divPayDate?: string;
  payoutRatio?: number;
  fiveYearAvgDivYield?: number;
  mktCap?: number;
  revenueGrowth?: number;
  earningsGrowth?: number;
  grossMargin?: number;
  operatingMargin?: number;
  profitMargin?: number;
  fcfYield?: number;
  netDebtEbitda?: number;
  debtToEquity?: number;
  currentRatio?: number;
  roe?: number;
  beta?: number;
  analyst?: { buy: number; hold: number; sell: number; targetHigh: number; targetLow: number };
  thesis?: string;
  bearCase?: string;
  realisedGL?: number | null;
  ytdPct?: number;
}

export const pToGBP = (p: number) => p / 100;

export interface HoldingComputed extends Holding {
  /** False when there's no price or exchange rate, so its value isn't known. */
  priced: boolean;
  marketValueGBP: number;
  costGBP: number;
  unrealisedGL: number;
  unrealisedPct: number;
  dayChangeGBP: number;
  dayChangePct: number;
  upsidePct: number;
  allocActual: number;
  /** Last price in the instrument's native currency (unconverted). */
  nativePrice: number;
  /** The native currency code, surfaced for display alongside the base value. */
  nativeCurrency: string;
}

/**
 * Resolve a holding's native→GBP factor. Prefers the server-stamped `fxToGBP`;
 * falls back to the historical rule (pence `/100`, pounds `1:1`) so GBP-only
 * data — and any holding without a stamped rate — behaves exactly as before.
 */
export function fxFactor(h: Pick<Holding, "currency" | "fxToGBP">): number {
  if (h.fxToGBP != null) return h.fxToGBP;
  return h.currency === "GBp" ? 1 / 100 : 1;
}

export function compute(
  holdings: Holding[],
  cashGBP: number,
): {
  rows: HoldingComputed[];
  marketValue: number;
  totalValue: number;
  cost: number;
  unrealisedGL: number;
  unrealisedPct: number;
  dayChangeGBP: number;
  dayChangePct: number;
  /** Holdings left out of the totals because their value isn't known. */
  unpriced: HoldingComputed[];
} {
  const rows: HoldingComputed[] = holdings.map((h) => {
    const f = fxFactor(h);
    const priced = h.lastPrice > 0 && f > 0;
    const value = priced ? h.lastPrice * h.units * f : 0;
    const cost = h.paidGBP ?? h.avgBuyP * h.units * f;
    const gain = priced ? value - cost : 0;
    const before = h.prevValueGBP ?? (h.prevClose || h.lastPrice) * h.units * f;
    return {
      ...h,
      priced,
      marketValueGBP: value,
      costGBP: cost,
      unrealisedGL: gain,
      unrealisedPct: priced && cost > 0 ? (gain / cost) * 100 : 0,
      dayChangeGBP: priced ? value - before : 0,
      dayChangePct: priced && h.prevClose > 0 ? (h.lastPrice / h.prevClose - 1) * 100 : 0,
      upsidePct:
        h.targetP > 0 && h.lastPrice > 0 ? ((h.targetP - h.lastPrice) / h.lastPrice) * 100 : 0,
      allocActual: 0,
      nativePrice: h.lastPrice,
      nativeCurrency: h.currency,
    };
  });
  // Counting an unknown value as nothing would look like losing everything.
  const known = rows.filter((r) => r.priced);
  const sum = (pick: (r: HoldingComputed) => number) => known.reduce((s, r) => s + pick(r), 0);
  const marketValue = sum((r) => r.marketValueGBP);
  const cost = sum((r) => r.costGBP);
  const gain = marketValue - cost;
  const dayChangeGBP = sum((r) => r.dayChangeGBP);
  const before = marketValue - dayChangeGBP;
  for (const r of rows)
    r.allocActual = marketValue > 0 ? (r.marketValueGBP / marketValue) * 100 : 0;
  return {
    rows,
    marketValue,
    totalValue: marketValue + cashGBP,
    cost,
    unrealisedGL: gain,
    unrealisedPct: cost > 0 ? (gain / cost) * 100 : 0,
    dayChangeGBP,
    dayChangePct: before > 0 ? (dayChangeGBP / before) * 100 : 0,
    unpriced: rows.filter((r) => !r.priced),
  };
}

export const bucketTargets: Record<Bucket, number> = {
  Fund: 50,
  Stock: 50,
};
