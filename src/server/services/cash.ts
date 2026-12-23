import { desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { cashFlows, portfolioMeta } from "@/server/db/schema";
import { cashStatements } from "./portfolio";

export async function getCashFlows(userId: string) {
  const [flows, [meta]] = await Promise.all([
    db
      .select()
      .from(cashFlows)
      .where(eq(cashFlows.userId, userId))
      .orderBy(desc(cashFlows.date), desc(cashFlows.createdAt), desc(cashFlows.id)),
    db.select().from(portfolioMeta).where(eq(portfolioMeta.userId, userId)).limit(1),
  ]);
  return { flows, cashGBP: meta?.cashGBP ?? 0 };
}

/** Moves the balance without recording why. */
export async function updateCash(userId: string, delta: number) {
  const [first, second] = cashStatements(userId, delta, 0);
  await db.batch([first, second]);
}

export async function setCashBalance(userId: string, amountGBP: number) {
  const [makeSureItExists] = cashStatements(userId, 0, 0);
  await db.batch([
    makeSureItExists,
    db.update(portfolioMeta).set({ cashGBP: amountGBP }).where(eq(portfolioMeta.userId, userId)),
  ]);
}
