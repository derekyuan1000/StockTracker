import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/fns/_middleware";
import * as edits from "@/server/mcp/edits";
import * as cash from "@/server/services/cash";
import * as market from "@/server/services/market";
import * as portfolio from "@/server/services/portfolio";
import * as transactions from "@/server/services/transactions";
import type { HistoryRange } from "@/server/market/types";

const Ticker = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .transform((s) => s.toUpperCase());
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Amount = z.number().positive().max(1e9);
const Id = z.object({ id: z.number().int().positive() });

const parse =
  <T extends z.ZodType>(schema: T) =>
  (raw: unknown): z.output<T> =>
    schema.parse(raw);

type Saved = {
  /** Why it wasn't saved, or null if it was. */
  problem: string | null;
  changeId: number | null;
  amountGBP?: number;
  note?: string;
};

/** Runs a change to the records. It's all saved or none of it is. */
async function save(
  run: () => Promise<{ changeId: number; amountGBP?: number; note?: string }>,
): Promise<Saved> {
  try {
    const { changeId, amountGBP, note } = await run();
    return { problem: null, changeId, amountGBP, note };
  } catch (e) {
    if (e instanceof edits.EditError) return { problem: e.message, changeId: null };
    console.error("[save]", e);
    return { problem: "That didn't save, and nothing was changed. Try again.", changeId: null };
  }
}

const onSite = (userId: string): edits.Editor => ({ userId, appName: edits.ON_SITE });

// ─── Portfolio ───────────────────────────────────────────────────────────────

export const getPortfolio = createServerFn()
  .middleware([authMiddleware])
  .handler(({ context }) => portfolio.getPortfolio(context.userId));

export const getPortfolioHistory = createServerFn()
  .middleware([authMiddleware])
  .validator(
    parse(z.object({ range: z.enum(["1D", "5D", "15D", "1M", "6M", "YTD", "1Y", "All"]) })),
  )
  .handler(({ data, context }) => portfolio.getPortfolioHistory(context.userId, data.range));

export const getPortfolioReturns = createServerFn()
  .middleware([authMiddleware])
  .handler(({ context }) => portfolio.getPortfolioReturns(context.userId));

export const getBenchmarkHistory = createServerFn()
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({
        ticker: Ticker,
        range: z.enum(["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "All"]),
      }),
    ),
  )
  .handler(({ data, context }) =>
    portfolio.getBenchmarkHistory(context.userId, data.ticker, data.range),
  );

// ─── Buying and selling ──────────────────────────────────────────────────────

/** Records a purchase or sale. The price is in the share's own currency, or that day's close. */
export const recordTrade = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({
        type: z.enum(["buy", "sell"]),
        ticker: Ticker,
        units: Amount,
        date: Day,
        price: Amount.optional(),
        useCashBalance: z.boolean(),
      }),
    ),
  )
  .handler(({ data, context }) =>
    save(() =>
      edits.recordTrade(onSite(context.userId), {
        ...data,
        ownCurrency: true,
        // Buying the same thing twice in a day is unusual, not wrong.
        allowDuplicate: true,
      }),
    ),
  );

const ImportRowSchema = z.object({
  line: z.number().int(),
  type: z.enum(["buy", "sell", "deposit", "withdrawal"]),
  ticker: z
    .string()
    .trim()
    .max(20)
    .transform((s) => s.toUpperCase()),
  units: z.number().nonnegative().max(1e9),
  price: Amount.nullable(),
  currency: z.string().max(5).nullable(),
  amountGBP: z.number().nonnegative().max(1e9),
  date: Day,
  note: z.string().max(200),
});

/** Checks a file's rows, and saves them all at once when `save` is on. */
export const importRows = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({
        rows: z.array(ImportRowSchema).min(1).max(2000),
        save: z.boolean(),
        includeRepeats: z.boolean(),
        useCashBalance: z.boolean(),
      }),
    ),
  )
  .handler(async ({ data: { rows, ...options }, context }) => {
    try {
      const result = await edits.importRows(onSite(context.userId), rows, options);
      return { problem: null, ...result };
    } catch (e) {
      if (!(e instanceof edits.EditError)) console.error("[import]", e);
      return {
        problem: e instanceof edits.EditError ? e.message : "That didn't work. Nothing was saved.",
        checks: [],
        added: 0,
        cashChangeGBP: 0,
      };
    }
  });

// ─── Fixing mistakes ─────────────────────────────────────────────────────────

export const getHoldingCost = createServerFn()
  .middleware([authMiddleware])
  .validator(parse(z.object({ ticker: Ticker })))
  .handler(({ data, context }) => edits.holdingCost(context.userId, data.ticker));

export const removeHolding = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(parse(z.object({ ticker: Ticker, returnToCashBalance: z.boolean() })))
  .handler(({ data, context }) => save(() => edits.removeHolding(onSite(context.userId), data)));

export const removePurchase = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    parse(z.object({ purchaseId: z.number().int().positive(), returnToCashBalance: z.boolean() })),
  )
  .handler(({ data, context }) => save(() => edits.removePurchase(onSite(context.userId), data)));

export const correctPurchase = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({
        purchaseId: z.number().int().positive(),
        units: Amount.optional(),
        price: Amount.optional(),
        priceCurrency: z.string().max(5).optional(),
        date: Day.optional(),
        adjustCashBalance: z.boolean(),
      }),
    ),
  )
  .handler(({ data, context }) => save(() => edits.correctPurchase(onSite(context.userId), data)));

// ─── Transactions ────────────────────────────────────────────────────────────

export const getTransactions = createServerFn()
  .middleware([authMiddleware])
  .handler(({ context }) => transactions.getTransactions(context.userId));

export const getTrades = createServerFn()
  .middleware([authMiddleware])
  .handler(({ context }) => transactions.getTrades(context.userId));

export const deleteTrade = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(parse(Id))
  .handler(({ data, context }) => transactions.deleteTrade(context.userId, data.id));

// ─── Notes ───────────────────────────────────────────────────────────────────

export const saveNotes = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({ ticker: Ticker, thesis: z.string().max(5000), bearCase: z.string().max(5000) }),
    ),
  )
  .handler(({ data, context }) => portfolio.saveNotes(context.userId, data));

// ─── Cash ────────────────────────────────────────────────────────────────────

export const getCashFlows = createServerFn()
  .middleware([authMiddleware])
  .handler(({ context }) => cash.getCashFlows(context.userId));

export const addCashFlow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({
        type: z.enum(["deposit", "withdrawal"]),
        amountGBP: Amount,
        note: z.string().max(200).default(""),
        date: Day,
      }),
    ),
  )
  .handler(({ data, context }) =>
    save(() => edits.recordCash(onSite(context.userId), { ...data, allowDuplicate: true })),
  );

export const deleteCashFlow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(parse(Id))
  .handler(({ data, context }) =>
    save(() => edits.removeCashEntry(onSite(context.userId), data.id)),
  );

export const setCashBalance = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(parse(z.object({ amountGBP: z.number().min(-1e9).max(1e9) })))
  .handler(({ data, context }) => cash.setCashBalance(context.userId, data.amountGBP));

// ─── Market data ─────────────────────────────────────────────────────────────

export const searchTicker = createServerFn()
  .middleware([authMiddleware])
  .validator(parse(z.object({ query: z.string().trim().min(1).max(60) })))
  .handler(({ data }) => market.searchTicker(data.query));

export const getPriceForDate = createServerFn()
  .middleware([authMiddleware])
  .validator(parse(z.object({ ticker: Ticker, date: Day })))
  .handler(({ data }) => market.getPriceForDate(data.ticker, data.date));

export const clearFundamentalsCache = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(parse(z.object({ ticker: Ticker })))
  .handler(({ data }) => market.clearFundamentalsCache(data.ticker));

export const getPriceHistory = createServerFn()
  .middleware([authMiddleware])
  .validator(
    parse(
      z.object({
        ticker: Ticker,
        range: z.enum(["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "All", "1H", "MAX_MO"]),
      }),
    ),
  )
  .handler(({ data }) => market.getPriceHistory(data.ticker, data.range as HistoryRange));

export const getNews = createServerFn()
  .middleware([authMiddleware])
  .validator(parse(z.object({ ticker: Ticker })))
  .handler(({ data }) => market.getNews(data.ticker));

export const getEarnings = createServerFn()
  .middleware([authMiddleware])
  .validator(parse(z.object({ ticker: Ticker })))
  .handler(({ data }) => market.getEarnings(data.ticker));
