import { and, asc, desc, eq, inArray, isNull, lt, ne } from "drizzle-orm";
import { db } from "@/server/db/client";
import { appChanges, cashFlows, holdings, lots, trades } from "@/server/db/schema";
import { fxRateOn } from "@/server/market/fx";
import { cashStatements } from "@/server/services/portfolio";
import { explain, replay, type ReplayTrade } from "@/server/services/replay";
import { costInPounds } from "@/server/services/series";
import { fetchCloseOn, fetchFundamentals, fetchQuote, fetchSplits } from "@/server/market/yahoo";

/**
 * Every change to someone's records: from the site, the API and connected AI apps.
 *
 * Each edit is worked out from the current records, then saved in one all-or-nothing batch
 * together with a note of what it changed. Undo puts back exactly what that note says.
 */

type Holding = typeof holdings.$inferSelect;
type Lot = typeof lots.$inferSelect;
type Trade = typeof trades.$inferSelect;
type Flow = typeof cashFlows.$inferSelect;
/** Keeps its id when it replaces a line, so the order they were recorded in stays the same. */
type NewTrade = Omit<Trade, "id" | "createdAt" | "userId"> &
  Partial<Pick<Trade, "id" | "createdAt">>;
type NewFlow = Omit<Flow, "id" | "createdAt" | "userId">;
type State = { holding: Holding | null; lots: Lot[] };
type Statement = Parameters<typeof db.batch>[0][number];

type Detail = {
  before: State;
  after: { held: boolean; thesis: string; bearCase: string; lots: string[] };
  cash: number;
  realised: number;
  addedTrades: NewTrade[];
  removedTrades: Trade[];
  addedFlows: NewFlow[];
  removedFlows: Flow[];
  /** Too big to take back in one step. */
  final?: boolean;
};

export type Editor = { userId: string; appName: string };

/** The name edits made on the site itself are saved under. */
export const ON_SITE = "You";

/** A problem to explain to the person, not a fault. */
export class EditError extends Error {}

/** The furthest ahead anywhere is, so nobody's today is ever "in the future". */
const latestToday = () => new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
const money = (n: number) =>
  `£${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const count = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 6 });
const fingerprint = (l: Pick<Lot, "units" | "buyPrice" | "dateBought">) =>
  `${l.dateBought}|${l.units.toFixed(6)}|${l.buyPrice.toFixed(6)}`;
const fingerprints = (rows: Pick<Lot, "units" | "buyPrice" | "dateBought">[]) =>
  rows.map(fingerprint).sort();

export function checkDate(date: string) {
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date)
    throw new EditError(`${date} isn't a real date.`);
  if (date > latestToday()) throw new EditError(`${date} is in the future.`);
  if (date < "1970-01-01") throw new EditError(`${date} is too long ago.`);
}

async function stateOf(userId: string, ticker: string): Promise<State> {
  if (!ticker) return { holding: null, lots: [] };
  const [[holding], rows] = await Promise.all([
    db
      .select()
      .from(holdings)
      .where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker)))
      .limit(1),
    db
      .select()
      .from(lots)
      .where(and(eq(lots.userId, userId), eq(lots.ticker, ticker)))
      .orderBy(asc(lots.dateBought), asc(lots.id)),
  ]);
  return { holding: holding ?? null, lots: rows };
}

const moveCash = (userId: string, cash: number, realised: number): Statement[] =>
  cash === 0 && realised === 0 ? [] : [...cashStatements(userId, cash, realised)];

type Plan = {
  summary: string;
  statements: Statement[];
  after: { held: boolean; thesis?: string; bearCase?: string; lots: Lot[] | NewLot[] };
  cash?: number;
  realised?: number;
  addedTrades?: NewTrade[];
  removedTrades?: Trade[];
  addedFlows?: NewFlow[];
  removedFlows?: Flow[];
};
type NewLot = Pick<Lot, "units" | "buyPrice" | "dateBought"> &
  Partial<Pick<Lot, "costGBP" | "paidFromCash" | "splitDate">>;

/**
 * Reads the records, plans the edit, and saves it. If another edit got in first, `seq` clashes,
 * nothing is saved, and it plans again from the new records.
 */
async function change(editor: Editor, ticker: string, plan: (state: State) => Promise<Plan>) {
  const { userId, appName } = editor;
  for (let attempt = 0; ; attempt++) {
    const [last] = await db
      .select({ seq: appChanges.seq })
      .from(appChanges)
      .where(eq(appChanges.userId, userId))
      .orderBy(desc(appChanges.seq))
      .limit(1);
    const seq = (last?.seq ?? 0) + 1;
    const before = await stateOf(userId, ticker);
    const p = await plan(before);
    const cash = p.cash ?? 0;
    const realised = p.realised ?? 0;
    const detail: Detail = {
      before,
      after: {
        held: p.after.held,
        thesis: p.after.thesis ?? before.holding?.thesis ?? "",
        bearCase: p.after.bearCase ?? before.holding?.bearCase ?? "",
        lots: fingerprints(p.after.lots),
      },
      cash,
      realised,
      addedTrades: p.addedTrades ?? [],
      removedTrades: p.removedTrades ?? [],
      addedFlows: p.addedFlows ?? [],
      removedFlows: p.removedFlows ?? [],
    };
    try {
      const [saved] = await db.batch([
        db
          .insert(appChanges)
          .values({
            userId,
            seq,
            appName,
            ticker,
            summary: p.summary,
            detail: JSON.stringify(detail),
          })
          .returning({ id: appChanges.id }),
        ...p.statements,
        ...detail.removedTrades.map((t) =>
          db.delete(trades).where(and(eq(trades.id, t.id), eq(trades.userId, userId))),
        ),
        ...detail.removedFlows.map((f) =>
          db.delete(cashFlows).where(and(eq(cashFlows.id, f.id), eq(cashFlows.userId, userId))),
        ),
        ...detail.addedTrades.map((t) => db.insert(trades).values({ ...t, userId })),
        ...detail.addedFlows.map((f) => db.insert(cashFlows).values({ ...f, userId })),
        ...moveCash(userId, cash, realised),
      ] as unknown as Parameters<typeof db.batch>[0]);
      return {
        changeId: (saved as unknown as { id: number }[])[0].id,
        saved: p.summary,
        cashChangeGBP: Number(cash.toFixed(2)),
      };
    } catch (e) {
      const clash = /UNIQUE|constraint/i.test(`${e} ${(e as Error)?.cause ?? ""}`);
      if (!clash || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 40 * 2 ** attempt * (1 + Math.random())));
    }
  }
}

// ─── Prices ──────────────────────────────────────────────────────────────────

const inWords = (currency: string) =>
  ({ GBp: "pence", GBP: "pounds", USD: "US dollars", EUR: "euros" })[currency] ?? currency;

type Known = { name: string; currency: string } | null | undefined;

/** Checks the share exists, puts the price in its own currency, and catches pence/pounds slips. */
async function priceOf(
  ticker: string,
  date: string,
  given?: { price: number; currency?: string },
  known?: Known,
) {
  const quote = await fetchQuote(ticker).catch(() => null);
  // Something already owned can still be sold or fixed while prices are down.
  if (!quote && !(known && given))
    throw new EditError(
      `Couldn't find "${ticker}", or prices aren't available right now. Check the ticker, or try again in a few minutes.`,
    );
  const name = quote?.name ?? known!.name;
  const currency = quote?.currency ?? known!.currency;
  const isFund = quote?.isFund || ticker.startsWith("0P");
  const [rate, close, splits] = await Promise.all([
    fxRateOn(currency, date),
    fetchCloseOn(ticker, date).catch(() => null),
    fetchSplits(ticker, date).catch(() => []),
  ]);
  if (!rate)
    throw new EditError(`The ${currency} exchange rate isn't available. Try again in a minute.`);
  const base = { name, currency, isFund, rate, splitDate: splits.at(-1)?.date ?? null };

  if (!given) {
    if (!close) throw new EditError(`There's no price for ${name} around ${date}. Give the price.`);
    return { ...base, price: Number(close.toFixed(4)), assumed: true, splitBy: 1 };
  }
  let price = given.price;
  if (given.currency && given.currency !== currency) {
    if (given.currency === "GBP" && currency === "GBp") price = Number((price * 100).toFixed(6));
    else if (given.currency === "GBp" && currency === "GBP") price /= 100;
    else
      throw new EditError(
        `${name} is priced in ${inWords(currency)}, not ${inWords(given.currency)}. Give the price in ${inWords(currency)}.`,
      );
  }
  // Past prices come adjusted for later splits. A price from before one is the old, bigger number.
  let splitBy = splits.reduce((n, x) => n * x.ratio, 1);
  if (splitBy !== 1 && close) {
    const off = (to: number) => Math.abs(Math.log(price / to));
    if (off(close * splitBy) < off(close)) price = Number((price / splitBy).toFixed(6));
    else splitBy = 1;
  } else splitBy = 1;
  if (close && (price > close * 20 || price < close / 20))
    throw new EditError(
      `${price} ${inWords(currency)} is a long way from the closing price that day, ${close.toFixed(2)}. Check whether it was meant to be pence or pounds.`,
    );
  return { ...base, price, assumed: false, splitBy };
}

async function refuseDuplicate(userId: string, t: NewTrade) {
  const sameDay = await db
    .select({ units: trades.units, price: trades.price })
    .from(trades)
    .where(
      and(
        eq(trades.userId, userId),
        eq(trades.type, t.type),
        eq(trades.ticker, t.ticker),
        eq(trades.date, t.date),
      ),
    );
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-4;
  const same = sameDay.some((o) => close(o.units, t.units) && close(o.price, t.price));
  if (same)
    throw new EditError(
      `That looks like it's already recorded: ${t.type} ${count(t.units)} ${t.ticker} on ${t.date}. If it really happened twice, set allowDuplicate.`,
    );
}

// ─── Buy and sell ────────────────────────────────────────────────────────────

export type TradeInput = {
  type: "buy" | "sell";
  ticker: string;
  units: number;
  date: string;
  price?: number;
  priceCurrency?: string;
  useCashBalance?: boolean;
  allowDuplicate?: boolean;
  /** Take a price without a currency to be in the share's own. For forms that say which it is. */
  ownCurrency?: boolean;
};

/** Takes units off the oldest purchases first. `cost` is what those units cost in pounds. */
function takeUnits<L extends NewLot>(owned: L[], units: number, costOf: (lot: L) => number) {
  let left = units;
  let cost = 0;
  const kept: L[] = [];
  const changed: { lot: L; rest: number }[] = [];
  for (const lot of owned) {
    const used = Math.min(left, lot.units);
    if (used <= 0) {
      kept.push(lot);
      continue;
    }
    left -= used;
    cost += (costOf(lot) * used) / lot.units;
    // Decimals don't always come out even, so a sliver counts as none.
    const rest = lot.units - used > 1e-9 ? lot.units - used : 0;
    if (rest) kept.push({ ...lot, units: rest, costGBP: (costOf(lot) * rest) / lot.units });
    changed.push({ lot, rest });
  }
  return { kept, changed, cost };
}

function checkOwned(name: string, owned: NewLot[], units: number, date: string) {
  const total = owned.reduce((n, l) => n + l.units, 0);
  if (!total) throw new EditError(`There's no ${name} in the portfolio to sell.`);
  if (units > total + 1e-9)
    throw new EditError(
      `You only own ${count(total)} of ${name}, so ${count(units)} can't be sold.`,
    );
  const then = owned.reduce((n, l) => (l.dateBought <= date ? n + l.units : n), 0);
  if (units > then + 1e-9)
    throw new EditError(
      `Only ${count(then)} of ${name} had been bought by ${date}. Check the date of the sale.`,
    );
}

export async function recordTrade(editor: Editor, input: TradeInput) {
  const { userId } = editor;
  const ticker = input.ticker.trim().toUpperCase();
  const { type, date } = input;
  checkDate(date);
  if (input.price != null && !input.priceCurrency && !input.ownCurrency)
    throw new EditError("Say which currency the price is in (priceCurrency), for example GBp.");
  const { holding: known } = await stateOf(userId, ticker);
  const q = await priceOf(
    ticker,
    date,
    input.price != null ? { price: input.price, currency: input.priceCurrency } : undefined,
    known,
  );
  const units = input.units * q.splitBy;
  const amountGBP = units * q.price * q.rate;
  const trade: NewTrade = {
    type,
    ticker,
    name: q.name,
    units,
    price: q.price,
    amountGBP,
    currency: q.currency,
    date,
  };
  const describe = `${count(units)} ${q.name} at ${q.price} ${inWords(q.currency)} on ${date}, ${money(amountGBP)}`;

  const result = await change(editor, ticker, async (state) => {
    // Checked here so that two identical requests at once can't both get in.
    if (!input.allowDuplicate) await refuseDuplicate(userId, trade);
    if (type === "buy") {
      const lot: NewLot = {
        units,
        buyPrice: q.price,
        dateBought: date,
        costGBP: amountGBP,
        paidFromCash: input.useCashBalance ?? false,
        splitDate: q.splitDate,
      };
      const statements: Statement[] = [];
      if (!state.holding) {
        const f = await fetchFundamentals(ticker).catch(() => null);
        statements.push(
          db.insert(holdings).values({
            userId,
            ticker,
            name: q.name,
            bucket: q.isFund ? "Fund" : "Stock",
            sector: f?.sector ?? "",
            currency: q.currency,
          }),
        );
      } else if (state.holding.currency !== q.currency) {
        statements.push(
          db
            .update(holdings)
            .set({ currency: q.currency })
            .where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker))),
        );
      }
      statements.push(db.insert(lots).values({ ...lot, userId, ticker }));
      return {
        summary: `Bought ${describe}`,
        statements,
        after: { held: true, lots: [...state.lots, lot] },
        cash: input.useCashBalance ? -amountGBP : 0,
        addedTrades: [trade],
      };
    }

    checkOwned(`${q.name} (${ticker})`, state.lots, units, date);
    const costs = new Map(
      await Promise.all(
        state.lots.map(async (l) => [l.id, await costInPounds(l, q.currency)] as const),
      ),
    );
    const { kept, changed, cost } = takeUnits(state.lots, units, (l) => costs.get(l.id)!);
    const statements: Statement[] = changed.map(({ lot, rest }) =>
      rest
        ? db
            .update(lots)
            .set({ units: rest, costGBP: (costs.get(lot.id)! * rest) / lot.units })
            .where(eq(lots.id, lot.id))
        : db.delete(lots).where(eq(lots.id, lot.id)),
    );
    if (!kept.length)
      statements.push(
        db.delete(holdings).where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker))),
      );
    return {
      summary: `Sold ${describe}`,
      statements,
      after: { held: kept.length > 0, lots: kept },
      cash: input.useCashBalance === false ? 0 : amountGBP,
      realised: amountGBP - cost,
      addedTrades: [trade],
    };
  });
  return {
    ...result,
    amountGBP: Number(amountGBP.toFixed(2)),
    ...(q.assumed && { note: "No price was given, so this used that day's close." }),
    ...(q.splitBy !== 1 && {
      note: `The shares have been split since, so this is saved as ${count(units)} at ${q.price}.`,
    }),
  };
}

// ─── Cash ────────────────────────────────────────────────────────────────────

export async function recordCash(
  editor: Editor,
  input: {
    type: "deposit" | "withdrawal";
    amountGBP: number;
    date: string;
    note?: string;
    allowDuplicate?: boolean;
  },
) {
  checkDate(input.date);
  const { type, amountGBP, date } = input;
  return change(editor, "", async () => {
    if (!input.allowDuplicate) {
      const [same] = await db
        .select({ id: cashFlows.id })
        .from(cashFlows)
        .where(
          and(
            eq(cashFlows.userId, editor.userId),
            eq(cashFlows.type, type),
            eq(cashFlows.date, date),
            eq(cashFlows.amountGBP, amountGBP),
          ),
        )
        .limit(1);
      if (same)
        throw new EditError(
          `A ${type} of ${money(amountGBP)} on ${date} is already recorded. If there were two, set allowDuplicate.`,
        );
    }
    return {
      summary: `${type === "deposit" ? "Paid in" : "Took out"} ${money(amountGBP)} on ${date}`,
      statements: [],
      after: { held: false, lots: [] },
      cash: type === "deposit" ? amountGBP : -amountGBP,
      addedFlows: [{ type, amountGBP, date, note: input.note?.trim() ?? "" }],
    };
  });
}

export async function removeCashEntry(editor: Editor, id: number) {
  const [flow] = await db
    .select()
    .from(cashFlows)
    .where(and(eq(cashFlows.id, id), eq(cashFlows.userId, editor.userId)))
    .limit(1);
  if (!flow) throw new EditError("That cash entry doesn't exist.");
  return change(editor, "", async () => ({
    summary: `Removed the ${flow.type} of ${money(flow.amountGBP)} on ${flow.date}`,
    statements: [],
    after: { held: false, lots: [] },
    cash: flow.type === "deposit" ? -flow.amountGBP : flow.amountGBP,
    removedFlows: [flow],
  }));
}

// ─── Fixing purchases ────────────────────────────────────────────────────────

async function findPurchase(userId: string, id: number) {
  const [lot] = await db
    .select()
    .from(lots)
    .where(and(eq(lots.id, id), eq(lots.userId, userId)))
    .limit(1);
  if (!lot) throw new EditError("That purchase doesn't exist.");
  return lot;
}

/** The transaction a purchase was saved with, if it can be told apart from the others. */
async function tradeFor(userId: string, lot: Lot, used: Trade[] = []) {
  const rows = await db
    .select()
    .from(trades)
    .where(
      and(
        eq(trades.userId, userId),
        eq(trades.type, "buy"),
        eq(trades.ticker, lot.ticker),
        eq(trades.date, lot.dateBought),
        eq(trades.price, lot.buyPrice),
        eq(trades.units, lot.units),
      ),
    )
    .orderBy(desc(trades.id));
  return rows.find((t) => !used.some((u) => u.id === t.id)) ?? null;
}

async function nameAndCurrency(userId: string, ticker: string) {
  const [quote, { holding }] = await Promise.all([
    fetchQuote(ticker).catch(() => null),
    stateOf(userId, ticker),
  ]);
  return {
    name: quote?.name ?? holding?.name ?? ticker,
    currency: quote?.currency ?? holding?.currency ?? "GBp",
  };
}

const stillThere = (state: State, lot: Lot) => {
  if (!state.lots.some((l) => l.id === lot.id && fingerprint(l) === fingerprint(lot)))
    throw new EditError("That purchase has just changed. Look it up again.");
};

export async function correctPurchase(
  editor: Editor,
  input: {
    purchaseId: number;
    units?: number;
    price?: number;
    priceCurrency?: string;
    date?: string;
    adjustCashBalance: boolean;
    ownCurrency?: boolean;
  },
) {
  const { userId } = editor;
  const lot = await findPurchase(userId, input.purchaseId);
  if (input.price != null && !input.priceCurrency && !input.ownCurrency)
    throw new EditError("Say which currency the price is in (priceCurrency), for example GBp.");
  const date = input.date ?? lot.dateBought;
  checkDate(date);
  const { holding } = await stateOf(userId, lot.ticker);
  // Keeping the old price doesn't need looking up, so a delisted share can still be fixed.
  const q =
    input.price != null
      ? await priceOf(
          lot.ticker,
          date,
          { price: input.price, currency: input.priceCurrency },
          holding,
        )
      : null;
  const price = q ? q.price : lot.buyPrice;
  const units = (input.units ?? lot.units) * (q?.splitBy ?? 1);
  const next: Lot = { ...lot, units, buyPrice: price, dateBought: date };
  if (fingerprint(next) === fingerprint(lot))
    throw new EditError("That's what it already says, so there's nothing to change.");
  const [old, { name, currency }] = await Promise.all([
    tradeFor(userId, lot),
    nameAndCurrency(userId, lot.ticker),
  ]);
  const paid = await costInPounds(lot, currency);
  // On the same day the exchange rate is the one it was saved at.
  const rate =
    date === lot.dateBought && paid
      ? paid / (lot.units * lot.buyPrice)
      : await fxRateOn(currency, date);
  if (!rate)
    throw new EditError(`The ${currency} exchange rate isn't available. Try again in a minute.`);
  const amountGBP = units * price * rate;
  next.costGBP = amountGBP;
  const difference = amountGBP - (old?.amountGBP ?? paid);

  const result = await change(editor, lot.ticker, async (state) => {
    stillThere(state, lot);
    return {
      summary:
        `Changed a ${name} purchase from ${count(lot.units)} at ${lot.buyPrice} on ${lot.dateBought} ` +
        `to ${count(units)} at ${price} on ${date}`,
      statements: [
        db
          .update(lots)
          .set({ units, buyPrice: price, dateBought: date, costGBP: amountGBP })
          .where(and(eq(lots.id, lot.id), eq(lots.userId, userId))),
      ],
      after: { held: true, lots: state.lots.map((l) => (l.id === lot.id ? next : l)) },
      cash: input.adjustCashBalance ? -difference : 0,
      removedTrades: old ? [old] : [],
      addedTrades: old ? [{ ...old, units, price, amountGBP, currency, date }] : [],
    };
  });
  return old
    ? result
    : { ...result, note: "No matching line was found in Transactions, so that list is unchanged." };
}

export async function removePurchase(
  editor: Editor,
  input: { purchaseId: number; returnToCashBalance: boolean },
) {
  const { userId } = editor;
  const lot = await findPurchase(userId, input.purchaseId);
  const old = await tradeFor(userId, lot);
  const { currency } = await nameAndCurrency(userId, lot.ticker);
  const cost = old?.amountGBP ?? (await costInPounds(lot, currency));

  const result = await change(editor, lot.ticker, async (state) => {
    stillThere(state, lot);
    const kept = state.lots.filter((l) => l.id !== lot.id);
    const statements: Statement[] = [
      db.delete(lots).where(and(eq(lots.id, lot.id), eq(lots.userId, userId))),
    ];
    if (!kept.length)
      statements.push(
        db
          .delete(holdings)
          .where(and(eq(holdings.userId, userId), eq(holdings.ticker, lot.ticker))),
      );
    return {
      summary: `Removed the purchase of ${count(lot.units)} ${state.holding?.name ?? lot.ticker} on ${lot.dateBought}`,
      statements,
      after: { held: kept.length > 0, lots: kept },
      cash: input.returnToCashBalance ? cost : 0,
      removedTrades: old ? [old] : [],
    };
  });
  return old
    ? result
    : { ...result, note: "No matching line was found in Transactions, so that list is unchanged." };
}

/**
 * What removing a holding does to its lines in Transactions. A purchase that has been part sold
 * is cut down to the part that was, so past sales keep the shares they sold.
 */
async function removalOf(userId: string, ticker: string, state: State, currency: string) {
  const old: Trade[] = [];
  const cutDown: Trade[] = [];
  let cost = 0;
  const all = await tradesOf(userId, ticker);
  const known = explain(all, state.lots);
  if (known) {
    for (const [id, lot] of known.pairs) {
      const trade = all.find((t) => t.id === id)!;
      const sold = trade.units - lot.units;
      old.push(trade);
      if (sold > 1e-9) {
        const amountGBP = (trade.amountGBP * sold) / trade.units;
        cutDown.push({ ...trade, units: sold, amountGBP });
        cost += trade.amountGBP - amountGBP;
      } else cost += trade.amountGBP;
    }
    return { old, cutDown, cost, linked: true };
  }
  for (const lot of state.lots) {
    const trade = await tradeFor(userId, lot, old);
    if (trade) old.push(trade);
    cost += trade?.amountGBP ?? (await costInPounds(lot, currency));
  }
  return { old, cutDown, cost, linked: false };
}

/** What `removeHolding` would do, to show before it's done. */
export async function holdingCost(userId: string, ticker: string) {
  const [{ currency }, state] = await Promise.all([
    nameAndCurrency(userId, ticker),
    stateOf(userId, ticker),
  ]);
  const paid = state.lots.map((l) => l.paidFromCash);
  const { cost, cutDown, linked } = await removalOf(userId, ticker, state, currency);
  return {
    costGBP: cost,
    paidFromCash: paid.every((p) => p === true) ? true : paid.includes(false) ? false : null,
    partSold: cutDown.length > 0,
    linked,
  };
}

/** Takes out everything held in one share, with the transactions it was bought in. */
export async function removeHolding(
  editor: Editor,
  input: { ticker: string; returnToCashBalance: boolean },
) {
  const { userId } = editor;
  const { ticker } = input;
  const { name, currency } = await nameAndCurrency(userId, ticker);
  return change(editor, ticker, async (state) => {
    if (!state.holding) throw new EditError("That has already been removed.");
    const { old, cutDown, cost } = await removalOf(userId, ticker, state, currency);
    return {
      summary: `Removed ${name}, ${count(state.lots.reduce((n, l) => n + l.units, 0))} units`,
      statements: [
        db.delete(lots).where(and(eq(lots.userId, userId), eq(lots.ticker, ticker))),
        db.delete(holdings).where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker))),
      ],
      after: { held: false, lots: [] },
      cash: input.returnToCashBalance ? cost : 0,
      removedTrades: old,
      addedTrades: cutDown,
    };
  });
}

// ─── Fixing any purchase or sale ─────────────────────────────────────────────

async function findTrade(userId: string, id: number) {
  const [trade] = await db
    .select()
    .from(trades)
    .where(and(eq(trades.id, id), eq(trades.userId, userId), inArray(trades.type, ["buy", "sell"])))
    .limit(1);
  if (!trade) throw new EditError("That transaction doesn't exist.");
  return trade;
}

const tradesOf = (userId: string, ticker: string) =>
  db
    .select()
    .from(trades)
    .where(and(eq(trades.userId, userId), eq(trades.ticker, ticker)));

/** The notes and details a holding had when it was last owned. */
async function lastHolding(userId: string, ticker: string) {
  const rows = await db
    .select({ detail: appChanges.detail })
    .from(appChanges)
    .where(and(eq(appChanges.userId, userId), eq(appChanges.ticker, ticker)))
    .orderBy(desc(appChanges.seq))
    .limit(20);
  for (const { detail } of rows) {
    const { holding } = (JSON.parse(detail) as Detail).before;
    if (holding) return withDate(holding);
  }
  return null;
}

/**
 * Swaps one line for another, or takes it out, and works out again what's owned and what was
 * gained from there. `next` is null to take it out.
 */
async function replaceTrade(
  editor: Editor,
  trade: Trade,
  next: Trade | null,
  { moveCash, summary }: { moveCash: boolean; summary: string },
) {
  const { userId } = editor;
  const { ticker } = trade;
  const { name, currency } = await nameAndCurrency(userId, ticker);
  let listOnly = false;

  const result = await change(editor, ticker, async (state) => {
    const all = await tradesOf(userId, ticker);
    const now = all.find((t) => t.id === trade.id);
    if (!now || now.units !== trade.units || now.price !== trade.price || now.date !== trade.date)
      throw new EditError("That transaction has just changed. Look it up again.");
    const lines = {
      removedTrades: [trade],
      addedTrades: next ? [next] : [],
    };

    const known = explain(all, state.lots);
    listOnly = !known;
    if (!known)
      return {
        summary,
        statements: [],
        after: { held: state.holding != null, lots: state.lots },
        ...lines,
      };

    // Units still owned know what they cost. Older lines may not have saved it in pounds correctly.
    const unitCost = new Map<number, number>();
    for (const t of all) {
      if (t.type !== "buy") continue;
      const lot = known.pairs.get(t.id);
      const paid = lot
        ? (await costInPounds(lot, currency)) / lot.units
        : t.currency
          ? t.amountGBP / t.units
          : t.price * ((await fxRateOn(currency, t.date)) ?? 0);
      unitCost.set(t.id, paid || t.amountGBP / t.units);
    }
    const costOf = (t: ReplayTrade) => unitCost.get(t.id) ?? t.amountGBP / t.units;
    const before = replay([...all].sort(known.order), costOf);
    if (next?.type === "buy") unitCost.set(next.id, next.amountGBP / next.units);
    const rest = all.filter((t) => t.id !== trade.id);
    const after = replay([...rest, ...(next ? [next] : [])].sort(known.order), costOf);

    const wrong =
      [...after.short][0] ?? [...after.early].find((id) => !before.early.has(id)) ?? null;
    if (wrong != null) {
      const sale = [...rest, ...(next ? [next] : [])].find((t) => t.id === wrong)!;
      throw new EditError(
        sale.id === trade.id
          ? `You didn't own ${count(sale.units)} of ${name} on ${sale.date}, so that can't be sold.`
          : `${count(sale.units)} of ${name} were sold on ${sale.date}, and this would leave too few to sell. Change or delete that sale first.`,
      );
    }
    if (!state.lots.length && after.lots.length) {
      const last = all.reduce((d, t) => (t.date > d ? t.date : d), "");
      if ((await fetchSplits(ticker, last).catch(() => [])).length)
        throw new EditError(
          `${name} shares have been split since these trades, so this can't be worked out. Delete the lines and record them again.`,
        );
    }

    const owned = after.lots.map((l): NewLot & Partial<Lot> => {
      const was = known.pairs.get(l.tradeId);
      const costGBP = unitCost.get(l.tradeId)! * l.units;
      return {
        ...(was ?? { paidFromCash: null }),
        units: l.units,
        buyPrice: l.buyPrice,
        dateBought: l.dateBought,
        costGBP,
      };
    });
    const mine = and(eq(holdings.userId, userId), eq(holdings.ticker, ticker));
    const statements: Statement[] = [
      db.delete(lots).where(and(eq(lots.userId, userId), eq(lots.ticker, ticker))),
      ...owned.map((l) => db.insert(lots).values({ ...l, userId, ticker })),
    ];
    let back: Holding | null = null;
    if (!owned.length) statements.push(db.delete(holdings).where(mine));
    else if (!state.holding) {
      back = await lastHolding(userId, ticker);
      const isFund = ticker.startsWith("0P");
      statements.unshift(
        db.insert(holdings).values(
          back ?? {
            userId,
            ticker,
            name,
            bucket: isFund ? "Fund" : "Stock",
            sector: (await fetchFundamentals(ticker).catch(() => null))?.sector ?? "",
            currency,
          },
        ),
      );
    }
    const paid = (t: Trade | null) => (t ? (t.type === "sell" ? t.amountGBP : -t.amountGBP) : 0);
    return {
      summary,
      statements,
      after: {
        held: owned.length > 0,
        ...(back && { thesis: back.thesis, bearCase: back.bearCase }),
        lots: owned,
      },
      cash: moveCash ? paid(next) - paid(trade) : 0,
      realised: after.realised - before.realised,
      ...lines,
    };
  });
  return listOnly
    ? { ...result, note: "Their other records don't add up to this one, so only the list changed." }
    : result;
}

/** The purchase a line recorded, if none of it has been sold. */
async function purchaseFor(userId: string, trade: Trade) {
  if (trade.type !== "buy") return null;
  const { lots: owned } = await stateOf(userId, trade.ticker);
  for (const lot of owned) if ((await tradeFor(userId, lot))?.id === trade.id) return lot;
  return null;
}

const describeTrade = (t: Trade) =>
  `${t.type === "buy" ? "purchase" : "sale"} of ${count(t.units)} ${t.name || t.ticker} on ${t.date}`;

export async function correctTransaction(
  editor: Editor,
  input: {
    transactionId: number;
    units?: number;
    price?: number;
    priceCurrency?: string;
    date?: string;
    adjustCashBalance: boolean;
  },
) {
  const { userId } = editor;
  const { transactionId, ...changes } = input;
  const trade = await findTrade(userId, transactionId);
  const lot = await purchaseFor(userId, trade);
  if (lot) return correctPurchase(editor, { purchaseId: lot.id, ...changes });

  if (input.price != null && !input.priceCurrency)
    throw new EditError("Say which currency the price is in (priceCurrency), for example GBp.");
  const date = input.date ?? trade.date;
  checkDate(date);
  const known = await nameAndCurrency(userId, trade.ticker);
  const currency = trade.currency ?? known.currency;
  const q =
    input.price != null
      ? await priceOf(
          trade.ticker,
          date,
          { price: input.price, currency: input.priceCurrency },
          { name: known.name, currency },
        )
      : null;
  const units = (input.units ?? trade.units) * (q?.splitBy ?? 1);
  const price = q?.price ?? trade.price;
  if (units === trade.units && price === trade.price && date === trade.date)
    throw new EditError("That's what it already says, so there's nothing to change.");
  const rate =
    date === trade.date && trade.currency
      ? trade.amountGBP / (trade.units * trade.price)
      : await fxRateOn(currency, date);
  if (!rate)
    throw new EditError(`The ${currency} exchange rate isn't available. Try again in a minute.`);
  const next: Trade = { ...trade, units, price, date, currency, amountGBP: units * price * rate };
  return replaceTrade(editor, trade, next, {
    moveCash: input.adjustCashBalance,
    summary:
      `Changed the ${describeTrade(trade)} ` +
      `from ${count(trade.units)} at ${trade.price} to ${count(units)} at ${price} on ${date}`,
  });
}

export async function removeTransaction(
  editor: Editor,
  input: { transactionId: number; adjustCashBalance: boolean },
) {
  const { userId } = editor;
  const trade = await findTrade(userId, input.transactionId);
  const lot = await purchaseFor(userId, trade);
  if (lot)
    return removePurchase(editor, {
      purchaseId: lot.id,
      returnToCashBalance: input.adjustCashBalance,
    });
  return replaceTrade(editor, trade, null, {
    moveCash: input.adjustCashBalance,
    summary: `Removed the ${describeTrade(trade)}`,
  });
}

// ─── Notes ───────────────────────────────────────────────────────────────────

export async function saveNotes(
  editor: Editor,
  input: { ticker: string; thesis?: string; bearCase?: string },
) {
  const { userId } = editor;
  const ticker = input.ticker.trim().toUpperCase();
  if (input.thesis == null && input.bearCase == null)
    throw new EditError("Give a thesis, a bear case, or both.");
  return change(editor, ticker, async ({ holding, lots: rows }) => {
    if (!holding) throw new EditError(`${ticker} isn't in the portfolio, so it can't have notes.`);
    const thesis = input.thesis?.trim() ?? holding.thesis;
    const bearCase = input.bearCase?.trim() ?? holding.bearCase;
    return {
      summary: `Updated the notes on ${holding.name}`,
      statements: [
        db
          .update(holdings)
          .set({ thesis, bearCase })
          .where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker))),
      ],
      after: { held: true, thesis, bearCase, lots: rows },
    };
  });
}

// ─── Undo ────────────────────────────────────────────────────────────────────

export async function recentChanges(userId: string, { limit = 20, appsOnly = false } = {}) {
  const rows = await db
    .select({
      id: appChanges.id,
      appName: appChanges.appName,
      summary: appChanges.summary,
      createdAt: appChanges.createdAt,
      undoneAt: appChanges.undoneAt,
    })
    .from(appChanges)
    .where(
      and(eq(appChanges.userId, userId), appsOnly ? ne(appChanges.appName, ON_SITE) : undefined),
    )
    .orderBy(desc(appChanges.seq))
    .limit(limit);
  return rows.map((r) => ({
    changeId: r.id,
    app: r.appName,
    what: r.summary,
    when: r.createdAt.toISOString(),
    undone: r.undoneAt != null,
    canUndo: r.undoneAt == null && !/^(Undid: |Imported )/.test(r.summary),
  }));
}

const withoutId = <T extends { id: number; userId: string; createdAt: Date }>({
  id: _id,
  userId: _user,
  createdAt: _at,
  ...rest
}: T) => rest;

const withDate = <T extends { createdAt: Date }>(row: T): T => ({
  ...row,
  createdAt: new Date(row.createdAt),
});

const changedSince = (ticker: string) =>
  new EditError(
    `${ticker} has changed since then, so undoing this would lose the later change. Undo the later one first.`,
  );

export async function undoChange(editor: Editor, changeId: number) {
  const { userId } = editor;
  const [row] = await db
    .select()
    .from(appChanges)
    .where(and(eq(appChanges.id, changeId), eq(appChanges.userId, userId)))
    .limit(1);
  if (!row) throw new EditError("That change doesn't exist.");
  if (row.undoneAt) throw new EditError("That change has already been undone.");
  if (row.summary.startsWith("Undid: "))
    throw new EditError("An undo can't be undone. Record it again instead.");
  const d = JSON.parse(row.detail) as Detail;
  if (d.final)
    throw new EditError("An import can't be undone in one go. Delete the lines instead.");
  const { ticker } = row;

  return change(editor, ticker, async (now) => {
    const same =
      !ticker ||
      ((now.holding != null) === d.after.held &&
        fingerprints(now.lots).join() === d.after.lots.join() &&
        (!now.holding ||
          (now.holding.thesis === d.after.thesis && now.holding.bearCase === d.after.bearCase)));
    if (!same) throw changedSince(ticker);
    const [again] = await db
      .select({ undoneAt: appChanges.undoneAt })
      .from(appChanges)
      .where(eq(appChanges.id, changeId));
    if (again?.undoneAt) throw new EditError("That change has already been undone.");

    // Lines this change added, found by what they say.
    const addedTrades = await Promise.all(
      d.addedTrades.map(async (t) => {
        const [found] = await db
          .select()
          .from(trades)
          .where(
            and(
              t.id ? eq(trades.id, t.id) : undefined,
              eq(trades.userId, userId),
              eq(trades.type, t.type),
              eq(trades.ticker, t.ticker),
              eq(trades.date, t.date),
              eq(trades.units, t.units),
              eq(trades.price, t.price),
            ),
          )
          .orderBy(desc(trades.id))
          .limit(1);
        if (!found) throw changedSince(ticker);
        return found;
      }),
    );
    const addedFlows = await Promise.all(
      d.addedFlows.map(async (f) => {
        const [found] = await db
          .select()
          .from(cashFlows)
          .where(
            and(
              eq(cashFlows.userId, userId),
              eq(cashFlows.type, f.type),
              eq(cashFlows.date, f.date),
              eq(cashFlows.amountGBP, f.amountGBP),
            ),
          )
          .orderBy(desc(cashFlows.id))
          .limit(1);
        // Removing it on the site has already put the cash back.
        if (!found) throw new EditError("That cash entry has already been removed.");
        return found;
      }),
    );

    const statements: Statement[] = [
      db
        .update(appChanges)
        .set({ undoneAt: new Date() })
        .where(and(eq(appChanges.id, changeId), isNull(appChanges.undoneAt))),
    ];
    if (ticker) {
      const mine = and(eq(lots.userId, userId), eq(lots.ticker, ticker));
      statements.push(db.delete(lots).where(mine));
      const { holding } = d.before;
      const here = and(eq(holdings.userId, userId), eq(holdings.ticker, ticker));
      if (!holding) statements.push(db.delete(holdings).where(here));
      else if (!now.holding) statements.push(db.insert(holdings).values(withDate(holding)));
      else
        statements.push(
          db
            .update(holdings)
            .set({ thesis: holding.thesis, bearCase: holding.bearCase })
            .where(here),
        );
      for (const lot of d.before.lots) statements.push(db.insert(lots).values(withDate(lot)));
    }
    return {
      summary: `Undid: ${row.summary}`,
      statements,
      after: {
        held: d.before.holding != null,
        thesis: d.before.holding?.thesis ?? "",
        bearCase: d.before.holding?.bearCase ?? "",
        lots: d.before.lots,
      },
      cash: -d.cash,
      realised: -d.realised,
      removedTrades: addedTrades,
      addedTrades: d.removedTrades.map(({ userId: _user, ...t }) => withDate(t)),
      removedFlows: addedFlows,
      addedFlows: d.removedFlows.map(withoutId),
    };
  });
}

// ─── Importing a file ────────────────────────────────────────────────────────

export type ImportRow = {
  /** Which line of the file it came from. */
  line: number;
  type: "buy" | "sell" | "deposit" | "withdrawal";
  ticker: string;
  units: number;
  price: number | null;
  /** Null when the file doesn't say, which means the share's own currency. */
  currency: string | null;
  amountGBP: number;
  date: string;
  note: string;
};

export type ImportCheck = { line: number; problem?: string; repeat?: boolean };

/**
 * Works a whole file through in date order, then saves it in one go or not at all. With `save`
 * off it only reports what it would do. Rows with a problem are always left out.
 */
export async function importRows(
  editor: Editor,
  rows: ImportRow[],
  options: { save: boolean; includeRepeats: boolean; useCashBalance: boolean },
) {
  const { userId } = editor;
  const order = { deposit: 0, buy: 1, sell: 2, withdrawal: 3 };
  const sorted = [...rows].sort(
    (a, b) => a.date.localeCompare(b.date) || order[a.type] - order[b.type] || a.line - b.line,
  );
  const tickers = [...new Set(sorted.map((r) => r.ticker).filter(Boolean))];
  const [oldTrades, oldFlows, states, quotes, last] = await Promise.all([
    db.select().from(trades).where(eq(trades.userId, userId)),
    db.select().from(cashFlows).where(eq(cashFlows.userId, userId)),
    Promise.all(tickers.map((t) => stateOf(userId, t))),
    Promise.all(tickers.map((t) => fetchQuote(t).catch(() => null))),
    db
      .select({ seq: appChanges.seq })
      .from(appChanges)
      .where(eq(appChanges.userId, userId))
      .orderBy(desc(appChanges.seq))
      .limit(1),
  ]);
  const about = new Map(
    tickers.map((t, i) => {
      const { holding, lots: owned } = states[i];
      return [
        t,
        {
          holding,
          quote: quotes[i],
          currency: quotes[i]?.currency ?? holding?.currency ?? null,
          name: quotes[i]?.name ?? holding?.name ?? t,
          owned: [...owned] as NewLot[],
          touched: false,
        },
      ];
    }),
  );
  for (const a of about.values())
    for (const l of a.owned) l.costGBP ??= await costInPounds(l as Lot, a.currency ?? "GBp");

  const checks: ImportCheck[] = [];
  const newTrades: NewTrade[] = [];
  const newFlows: NewFlow[] = [];
  let cash = 0;
  let realised = 0;
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-4;
  // Each line already saved can only account for one line of the file.
  const takeMatch = <T>(from: T[], same: (x: T) => boolean) => {
    const i = from.findIndex(same);
    if (i >= 0) from.splice(i, 1);
    return i >= 0;
  };

  for (const row of sorted) {
    const { line, date } = row;
    try {
      checkDate(date);
      if (row.type === "deposit" || row.type === "withdrawal") {
        const repeat = takeMatch(
          oldFlows,
          (f) => f.type === row.type && f.date === date && close(f.amountGBP, row.amountGBP),
        );
        checks.push({ line, repeat });
        if (repeat && !options.includeRepeats) continue;
        newFlows.push({ type: row.type, amountGBP: row.amountGBP, date, note: row.note });
        cash += row.type === "deposit" ? row.amountGBP : -row.amountGBP;
        continue;
      }
      const a = about.get(row.ticker)!;
      if (!a.currency)
        throw new EditError(`Couldn't find ${row.ticker}, or prices aren't available right now.`);
      if (!row.price) throw new EditError("There's no price.");
      const q = await priceOf(
        row.ticker,
        date,
        { price: row.price, currency: row.currency ?? undefined },
        { name: a.name, currency: a.currency },
      );
      const units = row.units * q.splitBy;
      const amountGBP = units * q.price * q.rate;
      const repeat = takeMatch(
        oldTrades,
        (t) =>
          t.type === row.type &&
          t.ticker === row.ticker &&
          t.date === date &&
          close(t.units, units) &&
          close(t.price, q.price),
      );
      if (!(repeat && !options.includeRepeats)) {
        if (row.type === "sell") {
          checkOwned(a.name, a.owned, units, date);
          const { kept, cost } = takeUnits(a.owned, units, (l) => l.costGBP ?? 0);
          a.owned = kept;
          realised += amountGBP - cost;
          cash += options.useCashBalance ? amountGBP : 0;
        } else {
          a.owned.push({
            units,
            buyPrice: q.price,
            dateBought: date,
            costGBP: amountGBP,
            paidFromCash: options.useCashBalance,
            splitDate: q.splitDate,
          });
          a.owned.sort((x, y) => x.dateBought.localeCompare(y.dateBought));
          cash -= options.useCashBalance ? amountGBP : 0;
        }
        a.touched = true;
        newTrades.push({
          type: row.type,
          ticker: row.ticker,
          name: a.name,
          units,
          price: q.price,
          amountGBP,
          currency: q.currency,
          date,
        });
      }
      checks.push({ line, repeat });
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      checks.push({ line, problem: e.message });
    }
  }

  const added = newTrades.length + newFlows.length;
  if (options.save && added) {
    const statements: Statement[] = [];
    for (const [ticker, a] of about) {
      if (!a.touched) continue;
      const mine = and(eq(holdings.userId, userId), eq(holdings.ticker, ticker));
      if (a.owned.length && !a.holding) {
        const f = await fetchFundamentals(ticker).catch(() => null);
        statements.push(
          db.insert(holdings).values({
            userId,
            ticker,
            name: a.name,
            bucket: a.quote?.isFund || ticker.startsWith("0P") ? "Fund" : "Stock",
            sector: f?.sector ?? "",
            currency: a.currency!,
          }),
        );
      }
      statements.push(db.delete(lots).where(and(eq(lots.userId, userId), eq(lots.ticker, ticker))));
      for (const l of a.owned)
        statements.push(
          db.insert(lots).values("id" in l ? withDate(l as Lot) : { ...l, userId, ticker }),
        );
      if (!a.owned.length && a.holding) statements.push(db.delete(holdings).where(mine));
    }
    for (let i = 0; i < newTrades.length; i += 50)
      statements.push(
        db.insert(trades).values(newTrades.slice(i, i + 50).map((t) => ({ ...t, userId }))),
      );
    for (let i = 0; i < newFlows.length; i += 50)
      statements.push(
        db.insert(cashFlows).values(newFlows.slice(i, i + 50).map((f) => ({ ...f, userId }))),
      );
    const detail: Detail = {
      before: { holding: null, lots: [] },
      after: { held: false, thesis: "", bearCase: "", lots: [] },
      cash,
      realised,
      addedTrades: [],
      removedTrades: [],
      addedFlows: [],
      removedFlows: [],
      final: true,
    };
    try {
      await db.batch([
        db.insert(appChanges).values({
          userId,
          seq: (last[0]?.seq ?? 0) + 1,
          appName: editor.appName,
          ticker: "",
          summary: `Imported ${added} ${added === 1 ? "line" : "lines"} from a file`,
          detail: JSON.stringify(detail),
        }),
        ...statements,
        ...moveCash(userId, cash, realised),
      ] as unknown as Parameters<typeof db.batch>[0]);
    } catch (e) {
      if (/UNIQUE|constraint/i.test(`${e} ${(e as Error)?.cause ?? ""}`))
        throw new EditError("Something else changed while this was saving. Try again.");
      throw e;
    }
  }
  return { checks, added, cashChangeGBP: Number(cash.toFixed(2)) };
}

// ─── Share splits ────────────────────────────────────────────────────────────

/** Run daily: when a share splits, everyone's units go up and their price paid comes down. */
export async function applySplits() {
  const owned = await db.selectDistinct({ ticker: lots.ticker }).from(lots);
  const recently = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  let applied = 0;
  for (const { ticker } of owned) {
    const splits = await fetchSplits(ticker, recently).catch(() => []);
    for (const { date, ratio } of splits) {
      const due = (
        await db
          .select()
          .from(lots)
          .where(and(eq(lots.ticker, ticker), lt(lots.dateBought, date)))
      ).filter(
        // Anything saved after the split was already in new shares.
        (l) => (l.splitDate ?? "") < date && l.createdAt.toISOString().slice(0, 10) < date,
      );
      for (const userId of new Set(due.map((l) => l.userId))) {
        // Their lines in Transactions change too, so the two still add up.
        const lines = (await tradesOf(userId, ticker)).filter(
          (t) =>
            (t.type === "buy" || t.type === "sell") &&
            t.date < date &&
            t.createdAt.toISOString().slice(0, 10) < date,
        );
        const mine = due.filter((l) => l.userId === userId);
        await db.batch([
          ...mine.map((l) =>
            db
              .update(lots)
              .set({ units: l.units * ratio, buyPrice: l.buyPrice / ratio, splitDate: date })
              .where(and(eq(lots.id, l.id), eq(lots.units, l.units))),
          ),
          ...lines.map((t) =>
            db
              .update(trades)
              .set({ units: t.units * ratio, price: t.price / ratio })
              .where(and(eq(trades.id, t.id), eq(trades.units, t.units))),
          ),
        ] as unknown as Parameters<typeof db.batch>[0]);
        applied += mine.length;
      }
    }
  }
  return { applied };
}
