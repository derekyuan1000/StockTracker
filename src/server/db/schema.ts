import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// better-auth tables (user, session, account, verification)
import { user } from "./auth-schema";

export * from "./auth-schema";

export const holdings = sqliteTable(
  "holdings",
  {
    userId: text("user_id").notNull(),
    ticker: text("ticker").notNull(),
    name: text("name").notNull(),
    bucket: text("bucket", { enum: ["Fund", "Stock"] }).notNull(),
    sector: text("sector").notNull().default(""),
    // Instrument's native currency (ISO code, or "GBp" for pence-quoted UK
    // listings). Free text rather than an enum so foreign holdings (USD/EUR/…)
    // can be priced correctly via FX. Legacy rows are all "GBp"/"GBP".
    currency: text("currency").notNull().default("GBp"),
    allocTarget: real("alloc_target").notNull().default(0),
    thesis: text("thesis").notNull().default(""),
    bearCase: text("bear_case").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [primaryKey({ columns: [t.userId, t.ticker] })],
);

// One row per purchase lot; avgBuyP = weighted avg across lots for a ticker
export const lots = sqliteTable(
  "lots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    ticker: text("ticker").notNull(),
    units: real("units").notNull(),
    buyPrice: real("buy_price").notNull(), // pence
    dateBought: text("date_bought").notNull(), // YYYY-MM-DD
    // What it cost in pounds at the time. Null on rows saved before this was kept.
    costGBP: real("cost_gbp"),
    // Whether the money came out of the cash tracked here. Null when we never asked.
    paidFromCash: integer("paid_from_cash", { mode: "boolean" }),
    // Date of the last share split already applied to units and buyPrice.
    splitDate: text("split_date"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.ticker],
      foreignColumns: [holdings.userId, holdings.ticker],
      name: "lots_holdings_user_ticker_fk",
    }).onDelete("cascade"),
    index("lots_user_id_idx").on(t.userId),
  ],
);

export const researchPicks = sqliteTable("research_picks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id").notNull(),
  week: integer("week").notNull(),
  company: text("company").notNull(),
  ticker: text("ticker").notNull(),
  sector: text("sector").notNull().default(""),
  moat: text("moat").notNull().default(""),
  roic: real("roic").notNull().default(0),
  pe: real("pe").notNull().default(0),
  fcfPositive: integer("fcf_positive", { mode: "boolean" }).notNull().default(false),
  lowDebt: integer("low_debt", { mode: "boolean" }).notNull().default(false),
  thesis: text("thesis").notNull().default(""),
  status: text("status").notNull().default("watchlist"),
  addedDate: text("added_date").notNull(),
  checklist: text("checklist", { mode: "json" })
    .$type<boolean[]>()
    .notNull()
    .default(sql`'[]'`),
});

// One row per user for portfolio-level scalars. Keyed by userId (unique index);
// `id` is the SQLite rowid and is auto-assigned for new rows.
export const portfolioMeta = sqliteTable(
  "portfolio_meta",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    cashGBP: real("cash_gbp").notNull().default(0),
    realisedGL: real("realised_gl").notNull().default(0),
  },
  (t) => [uniqueIndex("portfolio_meta_user_id_unique").on(t.userId)],
);

// Individual cash deposits and withdrawals
export const cashFlows = sqliteTable(
  "cash_flows",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    type: text("type", { enum: ["deposit", "withdrawal"] }).notNull(),
    amountGBP: real("amount_gbp").notNull(),
    note: text("note").notNull().default(""),
    date: text("date").notNull(), // YYYY-MM-DD
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("cash_flows_user_id_idx").on(t.userId)],
);

// All historical transactions (BUY/SELL/DEPOSIT/FEE) recorded at import time or on manual add
export const trades = sqliteTable(
  "trades",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    type: text("type", { enum: ["buy", "sell", "deposit", "fee"] }).notNull(),
    ticker: text("ticker").notNull().default(""),
    name: text("name").notNull().default(""),
    units: real("units").notNull().default(0),
    price: real("price").notNull().default(0),
    amountGBP: real("amount_gbp").notNull(),
    // Currency of `price`. Null on rows saved before this was kept.
    currency: text("currency"),
    date: text("date").notNull(), // YYYY-MM-DD
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [index("trades_user_id_idx").on(t.userId)],
);

// Per-user settings: public/private toggle, theme preference, onboarding flag
export const userSettings = sqliteTable("user_settings", {
  userId: text("user_id").primaryKey(),
  portfolioPublic: integer("portfolio_public", { mode: "boolean" }).notNull().default(false),
  theme: text("theme", { enum: ["dark", "light", "system"] })
    .notNull()
    .default("dark"),
  // Whether they picked the theme themselves. Until then each device keeps its own.
  themeChosen: integer("theme_chosen", { mode: "boolean" }).notNull().default(false),
  onboarded: integer("onboarded", { mode: "boolean" }).notNull().default(false),
  // Display/base currency for portfolio totals (ISO code). Display-only: all
  // stored math stays in GBP, this just re-denominates values at render.
  displayCurrency: text("display_currency").notNull().default("GBP"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// Per-ticker, per-kind cache so Yahoo isn't hit on every request (global, shared)
export const quoteCache = sqliteTable(
  "quote_cache",
  {
    ticker: text("ticker").notNull(),
    kind: text("kind", {
      enum: ["quote", "history", "fundamentals", "news", "earnings"],
    }).notNull(),
    payload: text("payload", { mode: "json" }).notNull(),
    fetchedAt: integer("fetched_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [primaryKey({ columns: [t.ticker, t.kind] })],
);

// Expo push notification tokens for mobile clients
export const pushTokens = sqliteTable("push_tokens", {
  token: text("token").primaryKey(),
  userId: text("user_id").notNull(),
  platform: text("platform", { enum: ["ios", "android"] }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// Price alert rules: notify when ticker crosses targetPrice (in quote currency)
export const alerts = sqliteTable("alerts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id").notNull(),
  ticker: text("ticker").notNull(),
  direction: text("direction", { enum: ["above", "below"] }).notNull(),
  targetPrice: real("target_price").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  triggeredAt: integer("triggered_at", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

// Per-user watchlist: tickers the user is tracking but doesn't necessarily own
export const watchlist = sqliteTable(
  "watchlist",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    ticker: text("ticker").notNull(),
    name: text("name").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex("watchlist_user_ticker_unique").on(t.userId, t.ticker)],
);

// Per-user per-day AI-generated portfolio narrative (cached to avoid re-calling Claude)
export const aiInsights = sqliteTable(
  "ai_insights",
  {
    userId: text("user_id").notNull(),
    day: text("day").notNull(), // YYYY-MM-DD
    narrative: text("narrative").notNull(),
    model: text("model").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

// Every edit an AI app makes, with enough about before and after to undo it exactly.
// `seq` counts up per person and is unique, so two edits can never be based on the same state.
export const appChanges = sqliteTable(
  "app_changes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    appName: text("app_name").notNull().default(""),
    summary: text("summary").notNull(),
    ticker: text("ticker").notNull().default(""),
    detail: text("detail").notNull(), // JSON, see src/server/mcp/edits.ts
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    undoneAt: integer("undone_at", { mode: "timestamp" }),
  },
  (t) => [uniqueIndex("app_changes_user_seq_unique").on(t.userId, t.seq)],
);
