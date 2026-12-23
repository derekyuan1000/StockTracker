import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import * as pub from "@/server/services/public";
import { PublicHistoryRangeSchema } from "@stocktracker/api-contracts";

export type { PeriodReturn } from "@/server/services/portfolio";
export type {
  LeaderboardEntry,
  PublicProfile,
  PublicTrade,
  TickerItem,
} from "@stocktracker/api-contracts";

const UserId = z.object({ userId: z.string().min(1).max(100) });

// No sign-in needed for any of these. The service checks each portfolio is public.

export const getPublicFeed = createServerFn()
  .validator((raw: unknown) =>
    z.object({ limit: z.number().int().min(1).max(50).default(20) }).parse(raw),
  )
  .handler(({ data }) => pub.getPublicFeed(data.limit));

export const getPublicLeaderboard = createServerFn().handler(() => pub.getPublicLeaderboard());

export const getPublicProfile = createServerFn()
  .validator((raw: unknown) => UserId.parse(raw))
  .handler(({ data }) => pub.getPublicProfile(data.userId));

export const getPublicTicker = createServerFn().handler(() => pub.getPublicTicker());

export const getPublicPortfolio = createServerFn()
  .validator((raw: unknown) => UserId.parse(raw))
  .handler(({ data }) => pub.getPublicPortfolioData(data.userId));

export const getPublicPortfolioHistory = createServerFn()
  .validator((raw: unknown) => UserId.extend({ range: PublicHistoryRangeSchema }).parse(raw))
  .handler(({ data }) => pub.getPublicPortfolioHistoryData(data.userId, data.range));

export const getPublicPortfolioReturns = createServerFn()
  .validator((raw: unknown) => UserId.parse(raw))
  .handler(({ data }) => pub.getPublicPortfolioReturnsData(data.userId));
