import type { RouteEntry } from "../router";
import * as edits from "@/server/mcp/edits";
import * as cash from "@/server/services/cash";
import { AddCashFlowSchema } from "@stocktracker/api-contracts";
import { z } from "zod";

export const cashRoutes: RouteEntry[] = [
  {
    method: "GET",
    pattern: "/api/v1/cash/flows",
    requireAuth: true,
    handler: async ({ userId }) => cash.getCashFlows(userId!),
  },
  {
    method: "POST",
    pattern: "/api/v1/cash/flows",
    requireAuth: true,
    handler: async ({ request, userId }) => {
      const body = AddCashFlowSchema.parse(await request.json());
      return edits.recordCash(
        { userId: userId!, appName: edits.ON_SITE },
        { ...body, allowDuplicate: true },
      );
    },
  },
  {
    method: "DELETE",
    pattern: "/api/v1/cash/flows/:id",
    requireAuth: true,
    handler: async ({ params, userId }) =>
      edits.removeCashEntry({ userId: userId!, appName: edits.ON_SITE }, Number(params.id)),
  },
  {
    method: "POST",
    pattern: "/api/v1/cash/adjust",
    requireAuth: true,
    handler: async ({ request, userId }) => {
      const { delta } = z
        .object({ delta: z.number().min(-1e9).max(1e9) })
        .parse(await request.json());
      await cash.updateCash(userId!, delta);
      return { ok: true };
    },
  },
  {
    method: "PUT",
    pattern: "/api/v1/cash/balance",
    requireAuth: true,
    handler: async ({ request, userId }) => {
      const { amountGBP } = z
        .object({ amountGBP: z.number().min(-1e9).max(1e9) })
        .parse(await request.json());
      await cash.setCashBalance(userId!, amountGBP);
      return { ok: true };
    },
  },
];
