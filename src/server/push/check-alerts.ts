import { eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { alerts, pushTokens } from "@/server/db/schema";
import { fetchQuote } from "@/server/market/yahoo";
import { sendPushNotifications, type PushMessage } from "./expo";

export async function checkAlerts(): Promise<{ triggered: number }> {
  const activeAlerts = await db.select().from(alerts).where(eq(alerts.active, true));

  if (activeAlerts.length === 0) return { triggered: 0 };

  const uniqueTickers = [...new Set(activeAlerts.map((a) => a.ticker))];
  const quoteMap = new Map<string, number>();
  await Promise.allSettled(
    uniqueTickers.map(async (ticker) => {
      try {
        const q = await fetchQuote(ticker);
        quoteMap.set(ticker, q.lastPrice);
      } catch {}
    }),
  );

  const hits = activeAlerts.filter((a) => {
    const price = quoteMap.get(a.ticker);
    if (price == null) return false;
    return a.direction === "above" ? price >= a.targetPrice : price <= a.targetPrice;
  });
  if (!hits.length) return { triggered: 0 };

  const devices = await db.select().from(pushTokens);
  const messages: PushMessage[] = hits.flatMap((a) =>
    devices
      .filter((d) => d.userId === a.userId)
      .map(({ token, platform }) => ({
        to: token,
        title: `Price Alert: ${a.ticker}`,
        body: `${a.ticker} is now ${quoteMap.get(a.ticker)!.toFixed(2)}, ${a.direction} your alert of ${a.targetPrice.toFixed(2)}`,
        platform,
      })),
  );
  // Sent first, so an alert isn't lost if sending fails.
  if (messages.length) await sendPushNotifications(messages);
  for (let i = 0; i < hits.length; i += 100)
    await db
      .update(alerts)
      .set({ active: false, triggeredAt: new Date() })
      .where(
        inArray(
          alerts.id,
          hits.slice(i, i + 100).map((a) => a.id),
        ),
      );
  return { triggered: hits.length };
}
