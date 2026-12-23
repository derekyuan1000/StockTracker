import { and, eq, inArray, lt, or } from "drizzle-orm";
import { db } from "@/server/db/client";
import { quoteCache } from "@/server/db/schema";
import {
  fetchEarnings,
  fetchCloseOn,
  fetchHistory,
  fetchNews,
  fetchQuote,
  searchSymbols,
} from "@/server/market/yahoo";
import { fxRateOn } from "@/server/market/fx";
import type { HistoryRange } from "@/server/market/types";

// ─── searchTicker ─────────────────────────────────────────────────────────────

/** Things you can own. Futures, options and indexes only get picked by mistake. */
export async function searchTicker(query: string) {
  const found = await searchSymbols(query);
  return found.filter((f) => !["FUTURE", "OPTION", "INDEX"].includes(f.kind));
}

// ─── getPriceHistory ─────────────────────────────────────────────────────────

export async function getPriceHistory(ticker: string, range: string) {
  return fetchHistory(ticker, range as HistoryRange);
}

// ─── getPriceForDate ─────────────────────────────────────────────────────────

/** The close on a day, with its currency and what one unit of that was worth in pounds. */
export async function getPriceForDate(ticker: string, date: string) {
  const quote = await fetchQuote(ticker).catch(() => null);
  if (!quote) return { price: 0, currency: null, rate: 0 };
  const [close, rate] = await Promise.all([
    fetchCloseOn(ticker, date).catch(() => null),
    fxRateOn(quote.currency, date),
  ]);
  return { price: close ?? 0, currency: quote.currency, rate: rate ?? 0 };
}

// ─── getQuotes ───────────────────────────────────────────────────────────────
// Bulk quote lookup for the watchlist. Reuses the 60s-cached fetchQuote; a failed
// ticker is omitted rather than failing the whole batch.

export async function getQuotes(tickers: string[]) {
  const results = await Promise.all(
    tickers.map(async (ticker) => {
      try {
        const q = await fetchQuote(ticker);
        return {
          ticker: q.ticker,
          name: q.name,
          lastPrice: q.lastPrice,
          prevClose: q.prevClose,
          currency: q.currency,
        };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((r): r is NonNullable<typeof r> => r !== null);
}

// ─── getNews ─────────────────────────────────────────────────────────────────

export async function getNews(ticker: string) {
  return fetchNews(ticker);
}

// ─── getEarnings ─────────────────────────────────────────────────────────────

export async function getEarnings(ticker: string) {
  return fetchEarnings(ticker);
}

// ─── clearFundamentalsCache ──────────────────────────────────────────────────

/**
 * Makes the next look-up of a share fetch it again. The saved copy stays, because it's shared by
 * everyone and is all there is if Yahoo doesn't answer.
 */
export async function clearFundamentalsCache(ticker: string) {
  const aMinuteAgo = new Date(Date.now() - 60_000);
  await db
    .update(quoteCache)
    .set({ fetchedAt: new Date(0) })
    .where(
      and(
        lt(quoteCache.fetchedAt, aMinuteAgo),
        or(
          eq(quoteCache.ticker, ticker),
          and(
            eq(quoteCache.kind, "history"),
            inArray(
              quoteCache.ticker,
              ["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "All", "1H", "MAX_MO"].map(
                (range) => `${ticker}:${range}`,
              ),
            ),
          ),
        ),
      ),
    );
}
