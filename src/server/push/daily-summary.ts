import { compute, fmtGBP, fmtGBPSigned } from "@stocktracker/shared";
import { lt } from "drizzle-orm";
import { db } from "@/server/db/client";
import { pushTokens, quoteCache } from "@/server/db/schema";
import { applySplits } from "@/server/mcp/edits";
import { getPortfolio } from "@/server/services/portfolio";
import { sendPushNotifications, type PushMessage } from "./expo";

/** The daily job: tidies up, then tells people with the phone app how the day went. */
export async function sendDailySummaries() {
  const { applied } = await applySplits();
  // Nothing else removes old prices, and each date looked up adds one.
  await db
    .delete(quoteCache)
    .where(lt(quoteCache.fetchedAt, new Date(Date.now() - 45 * 86_400_000)));

  const devices = await db.select().from(pushTokens);
  const messages: PushMessage[] = [];
  for (const userId of new Set(devices.map((d) => d.userId))) {
    try {
      const { holdings, cashGBP } = await getPortfolio(userId);
      const p = compute(holdings, cashGBP);
      if (!p.rows.length) continue;
      const body = `${fmtGBP(p.totalValue, 0)} (${fmtGBPSigned(p.dayChangeGBP, 0)} today)`;
      for (const { token, platform } of devices.filter((d) => d.userId === userId))
        messages.push({ to: token, title: "Portfolio Update", body, platform });
    } catch (e) {
      console.error("[daily summary]", e);
    }
  }
  if (messages.length) await sendPushNotifications(messages);
  return { sent: messages.length, splitsApplied: applied };
}
