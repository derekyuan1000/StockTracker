import { findFxRate } from "@/server/market/fx";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { holdings, lots, portfolioMeta, trades, userSettings } from "@/server/db/schema";
import { user } from "@/server/db/auth-schema";
import { fetchQuote, fetchTickerTape } from "@/server/market/yahoo";
import * as portfolioService from "@/server/services/portfolio";
import { costInPounds, pricesInPounds } from "./series";
import type { PeriodReturn } from "@/server/services/portfolio";
import type {
  LeaderboardEntry,
  PublicProfile,
  PublicTrade,
  TickerItem,
} from "@stocktracker/api-contracts";

// ─── getPublicFeed ────────────────────────────────────────────────────────────

export async function getPublicFeed(limit: number): Promise<PublicTrade[]> {
  const rows = await db
    .select({
      displayName: user.name,
      type: trades.type,
      ticker: trades.ticker,
      name: trades.name,
      units: trades.units,
      price: trades.price,
      amountGBP: trades.amountGBP,
      currency: trades.currency,
      date: trades.date,
    })
    .from(trades)
    .innerJoin(userSettings, eq(userSettings.userId, trades.userId))
    .innerJoin(user, eq(user.id, trades.userId))
    .where(and(eq(userSettings.portfolioPublic, true), inArray(trades.type, ["buy", "sell"])))
    .orderBy(desc(trades.createdAt))
    .limit(limit);
  return rows as PublicTrade[];
}

// ─── getPublicLeaderboard ─────────────────────────────────────────────────────

let board: { at: number; entries: Promise<LeaderboardEntry[]> } | null = null;

/** Public portfolios by total gain. Kept for five minutes, since it prices everyone's holdings. */
export function getPublicLeaderboard(): Promise<LeaderboardEntry[]> {
  if (board && Date.now() - board.at < 5 * 60_000) {
    // Someone may have gone private since.
    return board.entries.then(async (entries) => {
      const open = new Set((await publicUsers()).map((u) => u.userId));
      return entries.filter((e) => open.has(e.userId));
    });
  }
  const entries = buildLeaderboard();
  board = { at: Date.now(), entries };
  entries.catch(() => (board = null));
  return entries;
}

const publicUsers = () =>
  db
    .select({ userId: userSettings.userId, displayName: user.name })
    .from(userSettings)
    .innerJoin(user, eq(user.id, userSettings.userId))
    .where(eq(userSettings.portfolioPublic, true));

async function buildLeaderboard(): Promise<LeaderboardEntry[]> {
  const entries = await Promise.all(
    (await publicUsers()).map(({ userId, displayName }) =>
      leaderboardEntry(userId, displayName).catch((e) => {
        // One person's trouble shouldn't empty the list for everyone.
        console.error("[leaderboard]", e);
        return null;
      }),
    ),
  );
  return entries
    .filter((e): e is LeaderboardEntry => !!e && (e.costGBP > 0 || e.gainGBP !== 0))
    .sort((a, b) => b.gainPct - a.gainPct);
}

async function leaderboardEntry(userId: string, displayName: string): Promise<LeaderboardEntry> {
  const [buyRows, [meta], holdingRows, lotRows] = await Promise.all([
    db
      .select({ amountGBP: trades.amountGBP })
      .from(trades)
      .where(and(eq(trades.userId, userId), eq(trades.type, "buy"))),
    db.select().from(portfolioMeta).where(eq(portfolioMeta.userId, userId)).limit(1),
    db.select().from(holdings).where(eq(holdings.userId, userId)),
    db.select().from(lots).where(eq(lots.userId, userId)),
  ]);

  let unrealised = 0;
  let now = 0;
  let monthAgo = 0;
  let yearAgo = 0;
  await Promise.all(
    holdingRows.map(async (h) => {
      const mine = lotRows.filter((l) => l.ticker === h.ticker);
      const units = mine.reduce((n, l) => n + l.units, 0);
      const [quote, rate, month, year, costs] = await Promise.all([
        fetchQuote(h.ticker).catch(() => null),
        findFxRate(h.currency),
        pricesInPounds(h.ticker, h.currency, "1M"),
        pricesInPounds(h.ticker, h.currency, "1Y"),
        Promise.all(mine.map((l) => costInPounds(l, h.currency))),
      ]);
      // Without a price it counts as neither a gain nor a loss.
      if (!units || !quote || !rate) return;
      const price = quote.lastPrice * rate;
      unrealised += price * units - costs.reduce((a, b) => a + b, 0);
      now += price * units;
      monthAgo += (month[0]?.close ?? price) * units;
      yearAgo += (year[0]?.close ?? price) * units;
    }),
  );

  const invested = buyRows.reduce((sum, t) => sum + t.amountGBP, 0);
  const gain = (meta?.realisedGL ?? 0) + unrealised;
  return {
    displayName: displayName || "Anonymous",
    userId,
    costGBP: invested,
    gainGBP: gain,
    gainPct: invested > 0 ? (gain / invested) * 100 : 0,
    monthGainPct: monthAgo > 0 ? (now / monthAgo - 1) * 100 : null,
    yearGainPct: yearAgo > 0 ? (now / yearAgo - 1) * 100 : null,
  };
}

// ─── getPublicProfile ─────────────────────────────────────────────────────────

export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  const [settings] = await db
    .select({ portfolioPublic: userSettings.portfolioPublic })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);

  if (!settings?.portfolioPublic) return null;

  const [userData] = await db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!userData) return null;

  const [tradeRows, buyRows, [meta], tradeCount] = await Promise.all([
    db
      .select({
        displayName: user.name,
        type: trades.type,
        ticker: trades.ticker,
        name: trades.name,
        units: trades.units,
        price: trades.price,
        amountGBP: trades.amountGBP,
        currency: trades.currency,
        date: trades.date,
      })
      .from(trades)
      .innerJoin(user, eq(user.id, trades.userId))
      .where(and(eq(trades.userId, userId), inArray(trades.type, ["buy", "sell"])))
      .orderBy(desc(trades.createdAt))
      .limit(100),
    db
      .select({ amountGBP: trades.amountGBP })
      .from(trades)
      .where(and(eq(trades.userId, userId), eq(trades.type, "buy"))),
    db.select().from(portfolioMeta).where(eq(portfolioMeta.userId, userId)).limit(1),
    db.$count(trades, and(eq(trades.userId, userId), inArray(trades.type, ["buy", "sell"]))),
  ]);

  return {
    userId,
    displayName: userData.name ?? "Anonymous",
    trades: tradeRows as PublicTrade[],
    stats: {
      totalInvestedGBP: buyRows.reduce((sum, t) => sum + t.amountGBP, 0),
      realisedGL: meta?.realisedGL ?? 0,
      tradeCount,
    },
  };
}

// ─── getPublicTicker ──────────────────────────────────────────────────────────

export async function getPublicTicker(): Promise<TickerItem[]> {
  return fetchTickerTape();
}

// ─── getPublicPortfolioData ────────────────────────────────────────────────────

async function checkPublic(userId: string): Promise<boolean> {
  const [settings] = await db
    .select({ portfolioPublic: userSettings.portfolioPublic })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  return settings?.portfolioPublic === true;
}

export async function getPublicPortfolioData(userId: string) {
  if (!(await checkPublic(userId))) return null;
  const { holdings: list, realisedGL } = await portfolioService.getPortfolio(userId);
  return {
    // Notes, targets and cash are the owner's business, so they never leave the server.
    holdings: list.map(({ thesis: _t, bearCase: _b, allocTarget: _a, ...h }) => ({
      ...h,
      allocTarget: 0,
    })),
    cashGBP: 0,
    realisedGL,
  };
}

export async function getPublicPortfolioHistoryData(
  userId: string,
  range: string,
): Promise<{ ts: number; value: number; cost: number }[]> {
  if (!(await checkPublic(userId))) return [];
  return portfolioService.getPortfolioHistory(userId, range);
}

export async function getPublicPortfolioReturnsData(userId: string): Promise<PeriodReturn[]> {
  if (!(await checkPublic(userId))) return [];
  return portfolioService.getPortfolioReturns(userId);
}
