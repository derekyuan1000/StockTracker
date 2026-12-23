/**
 * Works out what someone owns by going through their trades from the start. Changing an old sale,
 * or a purchase that has been part sold, means running this again with the change made.
 */

export type ReplayTrade = {
  id: number;
  type: string;
  units: number;
  price: number;
  amountGBP: number;
  date: string;
};
export type OwnedLot = { units: number; buyPrice: number; dateBought: string };
export type ReplayLot = OwnedLot & { tradeId: number };

export type Replayed = {
  lots: ReplayLot[];
  /** Which purchase each sale came out of. */
  used: { saleId: number; buyId: number; units: number; date: string }[];
  /** Gain on everything sold, using `costOf` for what each unit cost. */
  realised: number;
  /** Sales of more than was owned. */
  short: Set<number>;
  /** Sales that used shares bought after the sale's own date. */
  early: Set<number>;
};

/** Oldest purchases are sold first, the same as when a sale is recorded. */
export function replay(trades: ReplayTrade[], costOf: (t: ReplayTrade) => number): Replayed {
  const costs = new Map<number, number>();
  let lots: ReplayLot[] = [];
  let realised = 0;
  const used: Replayed["used"] = [];
  const short = new Set<number>();
  const early = new Set<number>();
  for (const t of trades) {
    if (t.type === "buy") {
      costs.set(t.id, costOf(t));
      lots.push({ tradeId: t.id, units: t.units, buyPrice: t.price, dateBought: t.date });
      // A stable sort, so purchases on the same day stay in the order they were recorded.
      lots.sort((a, b) => a.dateBought.localeCompare(b.dateBought));
      continue;
    }
    if (t.type !== "sell") continue;
    let left = t.units;
    for (const lot of lots) {
      const units = Math.min(left, lot.units);
      if (units <= 0) continue;
      if (lot.dateBought > t.date && units > 1e-9) early.add(t.id);
      used.push({ saleId: t.id, buyId: lot.tradeId, units, date: t.date });
      left -= units;
      realised -= costs.get(lot.tradeId)! * units;
      // Decimals don't always come out even, so a sliver counts as none.
      lot.units = lot.units - units > 1e-9 ? lot.units - units : 0;
    }
    if (left > 1e-9) short.add(t.id);
    realised += t.amountGBP;
    lots = lots.filter((l) => l.units > 0);
  }
  return { lots, used, realised, short, early };
}

const byId = (a: ReplayTrade, b: ReplayTrade) => a.id - b.id;
const byDate = (a: ReplayTrade, b: ReplayTrade) =>
  a.date.localeCompare(b.date) || a.type.localeCompare(b.type) || a.id - b.id;

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

/** Which owned lot each replayed one is, or null if they don't all match up. */
export function pairUp<L extends OwnedLot>(made: ReplayLot[], owned: L[]): Map<number, L> | null {
  if (made.length !== owned.length) return null;
  const left = [...owned];
  const pairs = new Map<number, L>();
  for (const m of made) {
    const at = left.findIndex(
      (l) =>
        l.dateBought === m.dateBought && near(l.units, m.units) && near(l.buyPrice, m.buyPrice),
    );
    if (at < 0) return null;
    pairs.set(m.tradeId, left.splice(at, 1)[0]);
  }
  return pairs;
}

/**
 * Finds the order the trades have to be read in to arrive at what's owned now: usually the order
 * they were recorded in, otherwise by date. Null when they don't add up to it, for example because
 * a holding was removed or added without them.
 */
export function explain<L extends OwnedLot>(trades: ReplayTrade[], owned: L[]) {
  for (const order of [byId, byDate]) {
    const { lots, short } = replay([...trades].sort(order), () => 0);
    if (short.size) continue;
    const pairs = pairUp(lots, owned);
    if (pairs) return { order, pairs };
  }
  return null;
}
