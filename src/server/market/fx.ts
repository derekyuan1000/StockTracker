import { fetchCloseOn, fetchHistory, fetchQuote } from "./yahoo";
import type { HistoryRange } from "./types";

// FX moves far slower than share prices, so a 15-minute memory keeps calls down.
const FX_TTL_MS = 15 * 60_000;
const cache = new Map<string, { rate: number; at: number }>();

/** Currencies that some exchanges quote in hundredths, such as London in pence. */
const HUNDREDTHS: Record<string, string> = { GBp: "GBP", GBX: "GBP", ZAc: "ZAR", ILA: "ILS" };

/** The currency itself, without the pence. */
export const wholeCurrency = (code: string) => HUNDREDTHS[code] ?? code;

const scaled = (code: string) => {
  const whole = HUNDREDTHS[code];
  return whole ? { whole, scale: 1 / 100 } : { whole: code, scale: 1 };
};

/** Pounds per unit of a currency, or null when it isn't known. Never guesses. */
export async function findFxRate(code: string): Promise<number | null> {
  const { whole, scale } = scaled(code);
  if (whole === "GBP") return scale;
  const hit = cache.get(whole);
  if (hit && Date.now() - hit.at < FX_TTL_MS) return hit.rate * scale;
  try {
    const { lastPrice } = await fetchQuote(`${whole}GBP=X`);
    cache.set(whole, { rate: lastPrice, at: Date.now() });
    return lastPrice * scale;
  } catch {
    return hit ? hit.rate * scale : null;
  }
}

/** Pounds per unit of each currency. Zero means it isn't known. */
export async function getFxRates(codes: string[]): Promise<Record<string, number>> {
  const entries = await Promise.all(
    [...new Set(codes)].map(async (code) => [code, (await findFxRate(code)) ?? 0] as const),
  );
  return Object.fromEntries(entries);
}

/** The rate on a past day. Falls back to today's, then to null. */
export async function fxRateOn(code: string, date: string): Promise<number | null> {
  const { whole, scale } = scaled(code);
  if (whole === "GBP") return scale;
  const then = await fetchCloseOn(`${whole}GBP=X`, date).catch(() => null);
  return then ? then * scale : findFxRate(code);
}

/** Turns a price at a moment into pounds, using the rate from around then. */
export async function fxOverTime(
  code: string,
  range: HistoryRange,
): Promise<((ts: number) => number) | null> {
  const { whole, scale } = scaled(code);
  if (whole === "GBP") return () => scale;
  const [now, bars] = await Promise.all([
    findFxRate(code),
    fetchHistory(`${whole}GBP=X`, range).catch(() => []),
  ]);
  if (now == null) return null;
  if (bars.length < 2) return () => now;
  return (ts) => {
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bars[mid].ts <= ts) lo = mid;
      else hi = mid - 1;
    }
    return bars[lo].close * scale;
  };
}
