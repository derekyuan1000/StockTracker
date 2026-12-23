import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { trades } from "@/server/db/schema";
import { fetchQuote } from "@/server/market/yahoo";
import { fxRateOn } from "@/server/market/fx";
import { explain, replay } from "./replay";
import { costInPounds, startOf } from "./series";

type Lot = {
  ticker: string;
  units: number;
  buyPrice: number;
  dateBought: string;
  costGBP: number | null;
};
type Held = { ticker: string; currency: string; lots: Lot[] };

/** One purchase: how many it was, what it cost, and when parts of it were sold. */
export type Purchase = {
  at: number;
  units: number;
  costGBP: () => Promise<number>;
  sold: { at: number; units: number }[];
};
export type Owned = { ticker: string; currency: string; purchases: Purchase[] };

/**
 * Everything someone has owned since a date, including what they've sold. Where a share's trades
 * don't add up to what's held now, only what's held now can be trusted, so only that is counted.
 */
export async function ownedOverTime(userId: string, held: Held[], since = 0): Promise<Owned[]> {
  const rows = await db
    .select()
    .from(trades)
    .where(and(eq(trades.userId, userId), inArray(trades.type, ["buy", "sell"])));
  const byTicker = new Map<string, typeof rows>();
  for (const r of rows) byTicker.set(r.ticker, [...(byTicker.get(r.ticker) ?? []), r]);
  const heldByTicker = new Map(held.map((h) => [h.ticker, h]));

  const all = await Promise.all(
    [...new Set([...heldByTicker.keys(), ...byTicker.keys()])].map(async (ticker) => {
      const mine = heldByTicker.get(ticker);
      const lines = byTicker.get(ticker) ?? [];
      const known = lines.length ? explain(lines, mine?.lots ?? []) : null;
      if (!known) {
        if (!mine) return null;
        const purchases = mine.lots.map((l) => ({
          at: startOf(l.dateBought),
          units: l.units,
          costGBP: () => costInPounds(l, mine.currency),
          sold: [],
        }));
        return { ticker, currency: mine.currency, purchases };
      }
      const { used } = replay([...lines].sort(known.order), () => 0);
      // Sold before the period starts, so its prices aren't needed.
      const lastSale = Math.max(0, ...used.map((u) => startOf(u.date)));
      if (!mine && lastSale < since) return null;

      const currency =
        mine?.currency ??
        (await fetchQuote(ticker).catch(() => null))?.currency ??
        lines.find((l) => l.currency)?.currency;
      if (!currency) return null;
      const purchases = lines
        .filter((l) => l.type === "buy")
        .map((l) => {
          const at = startOf(l.date);
          const lot = known.pairs.get(l.id);
          return {
            at,
            units: l.units,
            costGBP: async () => {
              if (lot) return ((await costInPounds(lot, currency)) / lot.units) * l.units;
              if (l.currency) return l.amountGBP;
              return l.units * l.price * ((await fxRateOn(currency, l.date)) ?? 0);
            },
            sold: used
              .filter((u) => u.buyId === l.id)
              // A sale dated before its purchase can't take away what wasn't there yet.
              .map((u) => ({ at: Math.max(startOf(u.date), at), units: u.units })),
          };
        });
      return { ticker, currency, purchases };
    }),
  );
  return all.filter((o): o is Owned => o != null);
}

/** How much of a purchase was still owned at a moment. */
export const unitsLeft = (p: Purchase, ts: number) =>
  p.at > ts ? 0 : p.sold.reduce((n, s) => (s.at <= ts ? n - s.units : n), p.units);
