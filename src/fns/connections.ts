import { createServerFn } from "@tanstack/react-start";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { authMiddleware } from "@/fns/_middleware";
import { db } from "@/server/db/client";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
} from "@/server/db/auth-schema";

const ClientId = z.object({ clientId: z.string().min(1).max(100) });

/** The app asking to connect. Its name is whatever it says it is, so the page shows its address too. */
export const getConnectingApp = createServerFn()
  .middleware([authMiddleware])
  .validator((raw: unknown) => ClientId.parse(raw))
  .handler(async ({ data }) => {
    const [app] = await db
      .select({ name: oauthClient.name, disabled: oauthClient.disabled })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, data.clientId))
      .limit(1);
    return app && !app.disabled ? { name: app.name?.trim().slice(0, 60) || null } : null;
  });

export const getConnections = createServerFn()
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const rows = await db
      .select({
        clientId: oauthConsent.clientId,
        name: oauthClient.name,
        since: oauthConsent.createdAt,
      })
      .from(oauthConsent)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
      .where(eq(oauthConsent.userId, context.userId))
      .orderBy(desc(oauthConsent.createdAt));
    return rows.map((r) => ({
      clientId: r.clientId,
      name: r.name?.trim().slice(0, 60) || "Unnamed app",
      since: r.since ? r.since.toISOString().slice(0, 10) : null,
    }));
  });

export const disconnectApp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((raw: unknown) => ClientId.parse(raw))
  .handler(async ({ data, context }) => {
    // The approval goes first: /mcp checks it on every request.
    for (const table of [oauthConsent, oauthAccessToken, oauthRefreshToken]) {
      await db
        .delete(table)
        .where(and(eq(table.userId, context.userId), eq(table.clientId, data.clientId)));
    }
  });
