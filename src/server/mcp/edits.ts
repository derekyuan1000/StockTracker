import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { appChanges, cashFlows, holdings, lots, trades } from "@/server/db/schema";
import { getFxRate } from "@/server/market/fx";
import { cashStatements } from "@/server/services/portfolio";
import { fetchCloseOn, fetchFundamentals, fetchQuote } from "@/server/market/yahoo";

/**
 * Edits made by connected AI apps.
 *
 * Each edit is worked out from the current records, then saved in one all-or-nothing batch
 * together with a note of what it changed. Undo puts back exactly what that note says.
 */

type Holding = typeof holdings.$inferSelect;
type Lot = typeof lots.$inferSelect;
type Trade = typeof trades.$inferSelect;
type Flow = typeof cashFlows.$inferSelect;
type NewTrade = Omit<Trade, "id" | "createdAt" | "userId">;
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
};

type Editor = { userId: string; appName: string };

/** A problem to explain to the person, not a fault. */
export class EditError extends Error {}

const today = () => new Date().toISOString().slice(0, 10);
const money = (n: number) =>
  `£${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const count = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 6 });
const fingerprint = (l: Pick<Lot, "units" | "buyPrice" | "dateBought">) =>
  `${l.dateBought}|${l.units.toFixed(6)}|${l.buyPrice.toFixed(6)}`;
const fingerprints = (rows: Pick<Lot, "units" | "buyPrice" | "dateBought">[]) =>
  rows.map(fingerprint).sort();

function checkDate(date: string) {
  if (date > today()) throw new EditError(`${date} is in the future.`);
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
type NewLot = Pick<Lot, "units" | "buyPrice" | "dateBought">;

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
        ...detail.addedTrades.map((t) => db.insert(trades).values({ ...t, userId })),
        ...detail.addedFlows.map((f) => db.insert(cashFlows).values({ ...f, userId })),
        ...detail.removedTrades.map((t) =>
          db.delete(trades).where(and(eq(trades.id, t.id), eq(trades.userId, userId))),
        ),
        ...detail.removedFlows.map((f) =>
          db.delete(cashFlows).where(and(eq(cashFlows.id, f.id), eq(cashFlows.userId, userId))),
        ),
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

/** Checks the share exists, puts the price in its own currency, and catches pence/pounds slips. */
async function priceOf(ticker: string, date: string, given?: { price: number; currency: string }) {
  const quote = await fetchQuote(ticker).catch(() => null);
  if (!quote?.lastPrice)
    throw new EditError(`No share or fund found for "${ticker}". Use look_up_company to find it.`);
  const { currency, name } = quote;
  const rate = await getFxRate(currency);
  // The rate helper falls back to 1, which would quietly record dollars as pounds.
  if (rate === 1 && currency !== "GBP")
    throw new EditError(`The ${currency} exchange rate isn't available. Try again in a minute.`);

  const close = await fetchCloseOn(ticker, date).catch(() => null);

  if (!given) {
    if (!close) throw new EditError(`There's no price for ${name} around ${date}. Ask for it.`);
    return { name, currency, rate, price: Number(close.toFixed(4)), assumed: true };
  }
  let price = given.price;
  if (given.currency !== currency) {
    if (given.currency === "GBP" && currency === "GBp") price = Number((price * 100).toFixed(6));
    else if (given.currency === "GBp" && currency === "GBP") price /= 100;
    else
      throw new EditError(
        `${name} is priced in ${inWords(currency)}, not ${inWords(given.currency)}. Ask for the price in ${inWords(currency)}.`,
      );
  }
  if (close && (price > close * 20 || price < close / 20))
    throw new EditError(
      `${price} ${inWords(currency)} is a long way from the closing price that day, ${close.toFixed(2)}. Check whether it was meant to be pence or pounds, or whether the shares have been split since (use the units and price after the split).`,
    );
  return { name, currency, rate, price, assumed: false };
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
};

export async function recordTrade(editor: Editor, input: TradeInput) {
  const { userId } = editor;
  const ticker = input.ticker.trim().toUpperCase();
  const { type, units, date } = input;
  checkDate(date);
  if (input.price != null && !input.priceCurrency)
    throw new EditError("Say which currency the price is in (priceCurrency), for example GBp.");
  const q = await priceOf(
    ticker,
    date,
    input.price != null ? { price: input.price, currency: input.priceCurrency! } : undefined,
  );
  const amountGBP = units * q.price * q.rate;
  const trade: NewTrade = {
    type,
    ticker,
    name: q.name,
    units,
    price: q.price,
    amountGBP,
    date,
  };
  const describe = `${count(units)} ${q.name} at ${q.price} ${inWords(q.currency)} on ${date}, ${money(amountGBP)}`;

  const result = await change(editor, ticker, async (state) => {
    // Checked here so that two identical requests at once can't both get in.
    if (!input.allowDuplicate) await refuseDuplicate(userId, trade);
    if (type === "buy") {
      const lot: NewLot = { units, buyPrice: q.price, dateBought: date };
      const statements: Statement[] = [];
      if (!state.holding) {
        const f = await fetchFundamentals(ticker).catch(() => null);
        statements.push(
          db.insert(holdings).values({
            userId,
            ticker,
            name: q.name,
            bucket: ticker.startsWith("0P") ? "Fund" : "Stock",
            sector: f?.sector ?? "",
            currency: q.currency,
          }),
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

    const owned = state.lots.reduce((s, l) => s + l.units, 0);
    if (!owned) throw new EditError(`There's no ${q.name} (${ticker}) in the portfolio to sell.`);
    if (units > owned + 1e-9)
      throw new EditError(
        `They only own ${count(owned)} of ${q.name}, so ${count(units)} can't be sold.`,
      );

    // Oldest purchases go first, the same as on the site.
    let left = units;
    let soldCost = 0;
    const kept: Lot[] = [];
    const statements: Statement[] = [];
    for (const lot of state.lots) {
      const used = Math.min(left, lot.units);
      left -= used;
      soldCost += used * lot.buyPrice;
      const rest = lot.units - used;
      if (used === 0) kept.push(lot);
      else if (rest > 1e-9) {
        kept.push({ ...lot, units: rest });
        statements.push(db.update(lots).set({ units: rest }).where(eq(lots.id, lot.id)));
      } else statements.push(db.delete(lots).where(eq(lots.id, lot.id)));
    }
    if (!kept.length)
      statements.push(
        db.delete(holdings).where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker))),
      );
    return {
      summary: `Sold ${describe}`,
      statements,
      after: { held: kept.length > 0, lots: kept },
      cash: input.useCashBalance === false ? 0 : amountGBP,
      realised: amountGBP - soldCost * q.rate,
      addedTrades: [trade],
    };
  });
  return q.assumed
    ? { ...result, note: "No price was given, so this used that day's close." }
    : result;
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
  if (!flow)
    throw new EditError("That cash entry doesn't exist. Use list_transactions to find it.");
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
  if (!lot) throw new EditError("That purchase doesn't exist. Use list_holdings to find its id.");
  return lot;
}

/** The transaction a purchase was saved with, if it can be told apart from the others. */
async function tradeFor(userId: string, lot: Lot) {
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
  return rows[0] ?? null;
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
  },
) {
  const { userId } = editor;
  const lot = await findPurchase(userId, input.purchaseId);
  if (input.price != null && !input.priceCurrency)
    throw new EditError("Say which currency the price is in (priceCurrency), for example GBp.");
  const date = input.date ?? lot.dateBought;
  checkDate(date);
  const units = input.units ?? lot.units;
  const q = await priceOf(
    lot.ticker,
    date,
    input.price != null ? { price: input.price, currency: input.priceCurrency! } : undefined,
  ).catch((e) => {
    // Keeping the old price doesn't need a close for the new date.
    if (input.price == null && e instanceof EditError && /no price/.test(e.message)) return null;
    throw e;
  });
  const price = input.price != null && q ? q.price : lot.buyPrice;
  const next: Lot = { ...lot, units, buyPrice: price, dateBought: date };
  if (fingerprint(next) === fingerprint(lot))
    throw new EditError("That's what it already says, so there's nothing to change.");
  const quote = q ?? (await fetchQuote(lot.ticker));
  const rate = q?.rate ?? (await getFxRate(quote.currency));
  const old = await tradeFor(userId, lot);
  const amountGBP = units * price * rate;
  const difference = amountGBP - lot.units * lot.buyPrice * rate;

  const result = await change(editor, lot.ticker, async (state) => {
    stillThere(state, lot);
    return {
      summary:
        `Changed a ${quote.name} purchase from ${count(lot.units)} at ${lot.buyPrice} on ${lot.dateBought} ` +
        `to ${count(units)} at ${price} on ${date}`,
      statements: [
        db
          .update(lots)
          .set({ units, buyPrice: price, dateBought: date })
          .where(and(eq(lots.id, lot.id), eq(lots.userId, userId))),
      ],
      after: { held: true, lots: state.lots.map((l) => (l.id === lot.id ? next : l)) },
      cash: input.adjustCashBalance ? -difference : 0,
      removedTrades: old ? [old] : [],
      addedTrades: old
        ? [{ type: "buy", ticker: old.ticker, name: old.name, units, price, amountGBP, date }]
        : [],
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
  const [old, quote] = await Promise.all([
    tradeFor(userId, lot),
    fetchQuote(lot.ticker).catch(() => null),
  ]);
  const { holding } = await stateOf(userId, lot.ticker);
  const rate = await getFxRate(quote?.currency ?? holding?.currency ?? "GBp");
  const cost = old?.amountGBP ?? lot.units * lot.buyPrice * rate;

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

export async function recentChanges(userId: string, limit = 20) {
  const rows = await db
    .select({
      id: appChanges.id,
      appName: appChanges.appName,
      summary: appChanges.summary,
      createdAt: appChanges.createdAt,
      undoneAt: appChanges.undoneAt,
    })
    .from(appChanges)
    .where(eq(appChanges.userId, userId))
    .orderBy(desc(appChanges.seq))
    .limit(limit);
  return rows.map((r) => ({
    changeId: r.id,
    app: r.appName,
    what: r.summary,
    when: r.createdAt.toISOString(),
    undone: r.undoneAt != null,
    canUndo: r.undoneAt == null && !r.summary.startsWith("Undid: "),
  }));
}

const withDate = <T extends { createdAt: Date }>(row: T): T => ({
  ...row,
  createdAt: new Date(row.createdAt),
});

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
  const { ticker } = row;

  return change(editor, ticker, async (now) => {
    const same =
      !ticker ||
      ((now.holding != null) === d.after.held &&
        fingerprints(now.lots).join() === d.after.lots.join() &&
        (!now.holding ||
          (now.holding.thesis === d.after.thesis && now.holding.bearCase === d.after.bearCase)));
    if (!same)
      throw new EditError(
        `${ticker} has changed since then, so undoing this would lose the later change. Undo the later one first.`,
      );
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
      removedTrades: addedTrades.filter((t): t is Trade => !!t),
      addedTrades: d.removedTrades.map(({ id: _i, userId: _u, createdAt: _c, ...t }) => t),
      removedFlows: addedFlows,
      addedFlows: d.removedFlows.map(({ id: _i, userId: _u, createdAt: _c, ...f }) => f),
    };
  });
}
