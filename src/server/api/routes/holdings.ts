import type { RouteEntry } from "../router";
import * as edits from "@/server/mcp/edits";
import * as portfolio from "@/server/services/portfolio";
import {
  AddHoldingSchema,
  AddLotSchema,
  SaveNotesSchema,
  SellUnitsSchema,
  UpdateLotSchema,
} from "@stocktracker/api-contracts";

// These save exactly as the website does. Anything that can't be done answers with the reason.
const editor = (userId: string | null): edits.Editor => ({
  userId: userId!,
  appName: edits.ON_SITE,
});

/** `?returnCash=1` also puts the cost back into the cash balance. */
const returnCash = (query: URLSearchParams) => query.get("returnCash") === "1";

export const holdingsRoutes: RouteEntry[] = [
  {
    method: "POST",
    pattern: "/api/v1/holdings",
    requireAuth: true,
    handler: async ({ request, userId }) => {
      const b = AddHoldingSchema.parse(await request.json());
      return edits.recordTrade(editor(userId), {
        type: "buy",
        ticker: b.ticker,
        units: b.units,
        date: b.dateBought,
        price: b.price,
        useCashBalance: b.deductCash,
        ownCurrency: true,
        allowDuplicate: true,
      });
    },
  },
  {
    method: "DELETE",
    pattern: "/api/v1/holdings/:ticker",
    requireAuth: true,
    handler: async ({ params, query, userId }) =>
      edits.removeHolding(editor(userId), {
        ticker: params.ticker.toUpperCase(),
        returnToCashBalance: returnCash(query),
      }),
  },
  {
    method: "PUT",
    pattern: "/api/v1/holdings/:ticker/notes",
    requireAuth: true,
    handler: async ({ request, params, userId }) => {
      const body = SaveNotesSchema.parse({ ...(await request.json()), ticker: params.ticker });
      await portfolio.saveNotes(userId!, body);
      return { ok: true };
    },
  },
  {
    method: "POST",
    pattern: "/api/v1/holdings/:ticker/sell",
    requireAuth: true,
    handler: async ({ request, params, userId }) => {
      const b = SellUnitsSchema.parse({ ...(await request.json()), ticker: params.ticker });
      return edits.recordTrade(editor(userId), {
        type: "sell",
        ...b,
        date: b.date ?? new Date().toISOString().slice(0, 10),
        ownCurrency: true,
        allowDuplicate: true,
      });
    },
  },
  {
    method: "POST",
    pattern: "/api/v1/lots",
    requireAuth: true,
    handler: async ({ request, userId }) => {
      const { deductCash, ...b } = AddLotSchema.parse(await request.json());
      return edits.recordTrade(editor(userId), {
        type: "buy",
        ...b,
        useCashBalance: deductCash,
        ownCurrency: true,
        allowDuplicate: true,
      });
    },
  },
  {
    method: "PUT",
    pattern: "/api/v1/lots/:id",
    requireAuth: true,
    handler: async ({ request, params, userId }) => {
      const b = UpdateLotSchema.parse({ ...(await request.json()), id: Number(params.id) });
      return edits.correctPurchase(editor(userId), {
        purchaseId: b.id,
        units: b.units,
        price: b.price,
        date: b.date,
        adjustCashBalance: b.adjustCash,
        ownCurrency: true,
      });
    },
  },
  {
    method: "DELETE",
    pattern: "/api/v1/lots/:id",
    requireAuth: true,
    handler: async ({ params, query, userId }) =>
      edits.removePurchase(editor(userId), {
        purchaseId: Number(params.id),
        returnToCashBalance: returnCash(query),
      }),
  },
];
