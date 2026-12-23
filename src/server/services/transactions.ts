import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { holdings, lots, trades } from "@/server/db/schema";
import { getFxRates } from "@/server/market/fx";
import { fetchQuote } from "@/server/market/yahoo";
import { explain } from "./replay";
import { costInPounds } from "./series";

/** Every purchase still held, with what it cost and what it's worth now. */
export async function getTransactions(userId: string) {
  const [lotRows, holdingRows] = await Promise.all([
    db
      .select()
      .from(lots)
      .where(eq(lots.userId, userId))
      .orderBy(desc(lots.dateBought), desc(lots.id)),
    db.select().from(holdings).where(eq(holdings.userId, userId)),
  ]);

  const holdingByTicker = new Map(holdingRows.map((h) => [h.ticker, h]));
  const tickers = [...new Set(lotRows.map((l) => l.ticker))];
  const quoteArr = await Promise.all(tickers.map((t) => fetchQuote(t).catch(() => null)));
  const quoteByTicker = new Map(tickers.map((t, i) => [t, quoteArr[i]]));

  const currencyOf = (ticker: string) =>
    quoteByTicker.get(ticker)?.currency ?? holdingByTicker.get(ticker)?.currency ?? "GBp";
  const fxRates = await getFxRates(tickers.map(currencyOf));

  return Promise.all(
    lotRows.map(async (lot) => {
      const currency = currencyOf(lot.ticker);
      const costGBP = await costInPounds(lot, currency);
      const rate = fxRates[currency] ?? 0;
      const lastPrice = rate ? (quoteByTicker.get(lot.ticker)?.lastPrice ?? 0) : 0;
      const valueGBP = lastPrice * lot.units * rate;
      const gainGBP = lastPrice ? valueGBP - costGBP : 0;
      return {
        id: lot.id,
        ticker: lot.ticker,
        name: holdingByTicker.get(lot.ticker)?.name ?? lot.ticker,
        currency,
        units: lot.units,
        buyPrice: lot.buyPrice,
        dateBought: lot.dateBought,
        costGBP,
        /** Zero when there's no price, and then value and gain mean nothing. */
        lastPrice,
        valueGBP,
        gainGBP,
        gainPct: costGBP > 0 ? (gainGBP / costGBP) * 100 : 0,
      };
    }),
  );
}

/**
 * Purchases and sales, newest first. `purchaseId` is set on purchases none of which has been sold.
 * `linked` is false when changing a line can't change what's owned, because the lines for that
 * share don't add up to it.
 */
export async function getTrades(userId: string) {
  const [tradeRows, holdingRows, lotRows] = await Promise.all([
    db
      .select()
      .from(trades)
      .where(eq(trades.userId, userId))
      .orderBy(desc(trades.date), desc(trades.createdAt), desc(trades.id)),
    db
      .select({ ticker: holdings.ticker, name: holdings.name, currency: holdings.currency })
      .from(holdings)
      .where(eq(holdings.userId, userId)),
    db
      .select()
      .from(lots)
      .where(eq(lots.userId, userId))
      .orderBy(asc(lots.dateBought), asc(lots.id)),
  ]);
  const byTicker = new Map(holdingRows.map((h) => [h.ticker, h]));
  const known = new Map(
    [...new Set(tradeRows.map((t) => t.ticker))].map((ticker) => [
      ticker,
      explain(
        tradeRows.filter((t) => t.ticker === ticker),
        lotRows.filter((l) => l.ticker === ticker),
      ),
    ]),
  );
  const unmatched = [...lotRows].reverse();
  return tradeRows.map((t) => {
    // The purchase this line recorded, if none of it has been sold since.
    const at =
      t.type === "buy"
        ? unmatched.findIndex(
            (l) =>
              l.ticker === t.ticker &&
              l.dateBought === t.date &&
              l.units === t.units &&
              l.buyPrice === t.price,
          )
        : -1;
    const lot = at >= 0 ? unmatched.splice(at, 1)[0] : null;
    const holding = byTicker.get(t.ticker);
    const story = known.get(t.ticker);
    return {
      ...t,
      name: t.name || holding?.name || t.ticker,
      currency: t.currency ?? holding?.currency ?? null,
      purchaseId: lot?.id ?? null,
      paidFromCash: (lot ?? story?.pairs.get(t.id))?.paidFromCash ?? null,
      linked: lot != null || story != null,
    };
  });
}

/** Takes a line off the list. Holdings and cash stay as they are. */
export async function deleteTrade(userId: string, id: number) {
  await db.delete(trades).where(and(eq(trades.id, id), eq(trades.userId, userId)));
}
