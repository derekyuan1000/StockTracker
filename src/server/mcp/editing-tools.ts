import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  EditError,
  correctPurchase,
  correctTransaction,
  recentChanges,
  recordCash,
  recordTrade,
  removeCashEntry,
  removePurchase,
  removeTransaction,
  saveNotes,
  undoChange,
} from "./edits";

const ADDS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};
const REPLACES = { ...ADDS, destructiveHint: true };

const id = z.number().int().positive();
const day = z.iso.date().describe("YYYY-MM-DD");
const units = z.number().positive().max(1e9);
const price = z.number().positive().max(1e9);
const priceCurrency = z
  .string()
  .regex(/^[A-Z]{2}[A-Zp]$/)
  .describe(
    "Currency of `price`: GBp for pence, GBP for pounds, USD for dollars. London shares are usually quoted in pence, so 460p is 460 with GBp, and £4.60 is 4.60 with GBP",
  );

const reply = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
});

/** Turns an expected problem into something the app can pass on, and hides anything else. */
async function run(work: () => Promise<unknown>) {
  try {
    return reply(await work());
  } catch (e) {
    if (!(e instanceof EditError)) console.error("[mcp edit]", e);
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: e instanceof EditError ? e.message : "That didn't save. Nothing was changed.",
        },
      ],
    };
  }
}

/** Tools for apps the person has allowed to make changes. */
export function addEditingTools(server: McpServer, editor: { userId: string; appName: string }) {
  server.registerTool(
    "record_trades",
    {
      title: "Record purchases and sales",
      description:
        "Adds purchases or sales that have already happened to the person's records. It doesn't place real trades. Put several in one call, oldest first; they're saved in order and it stops at the first problem.",
      inputSchema: {
        trades: z
          .array(
            z.object({
              type: z.enum(["buy", "sell"]),
              ticker: z.string().min(1).max(20).describe("For example TSCO.L or AAPL"),
              units,
              date: day,
              price: price
                .optional()
                .describe("Price per unit. Leave out to use that day's closing price"),
              priceCurrency: priceCurrency.optional(),
              useCashBalance: z
                .boolean()
                .optional()
                .describe(
                  "Whether it changes the cash balance tracked here. Purchases: false unless they say it came out of that cash. Sales: true unless they say otherwise",
                ),
              allowDuplicate: z
                .boolean()
                .optional()
                .describe("Only if they confirm an identical trade really happened twice"),
            }),
          )
          .min(1)
          .max(25),
      },
      annotations: ADDS,
    },
    ({ trades }) =>
      run(async () => {
        const saved = [];
        for (const [i, trade] of trades.entries()) {
          try {
            saved.push(await recordTrade(editor, trade));
          } catch (e) {
            if (!saved.length) throw e;
            if (!(e instanceof EditError)) console.error("[mcp edit]", e);
            return {
              saved,
              stoppedAt: `Trade ${i + 1} (${trade.ticker}) wasn't saved, or anything after it`,
              problem: e instanceof EditError ? e.message : "It didn't save.",
            };
          }
        }
        return { saved };
      }),
  );

  server.registerTool(
    "record_cash",
    {
      title: "Record a deposit or withdrawal",
      description: "Adds money paid in or taken out, in pounds, and updates the cash balance.",
      inputSchema: {
        type: z.enum(["deposit", "withdrawal"]),
        amountGBP: z.number().positive().max(1e9),
        date: day,
        note: z.string().max(200).optional(),
        allowDuplicate: z.boolean().optional().describe("Only if they confirm there were two"),
      },
      annotations: ADDS,
    },
    (input) => run(() => recordCash(editor, input)),
  );

  server.registerTool(
    "correct_purchase",
    {
      title: "Correct a purchase",
      description:
        "Fixes the units, price or date of a purchase, and its line in Transactions. Get purchaseId from list_holdings.",
      inputSchema: {
        purchaseId: id,
        units: units.optional(),
        price: price.optional(),
        priceCurrency: priceCurrency.optional(),
        date: day.optional(),
        adjustCashBalance: z
          .boolean()
          .describe(
            "Whether to move the cash balance by the difference. True only if the purchase came out of it",
          ),
      },
      annotations: REPLACES,
    },
    (input) => run(() => correctPurchase(editor, input)),
  );

  server.registerTool(
    "remove_purchase",
    {
      title: "Remove a purchase",
      description:
        "Deletes a purchase recorded by mistake, and its line in Transactions. If the shares were sold, record the sale with record_trades instead. Get purchaseId from list_holdings.",
      inputSchema: {
        purchaseId: id,
        returnToCashBalance: z
          .boolean()
          .describe("Whether to put its cost back into cash. True only if it came out of it"),
      },
      annotations: REPLACES,
    },
    (input) => run(() => removePurchase(editor, input)),
  );

  server.registerTool(
    "correct_transaction",
    {
      title: "Correct a sale or purchase",
      description:
        "Fixes the units, price or date of any sale or purchase, including ones partly sold since, and works out holdings and gains again. Get transactionId from list_transactions.",
      inputSchema: {
        transactionId: id,
        units: units.optional(),
        price: price.optional(),
        priceCurrency: priceCurrency.optional(),
        date: day.optional(),
        adjustCashBalance: z
          .boolean()
          .describe(
            "Whether to move the cash balance by the difference. True only if the trade went through it",
          ),
      },
      annotations: REPLACES,
    },
    (input) => run(() => correctTransaction(editor, input)),
  );

  server.registerTool(
    "remove_transaction",
    {
      title: "Remove a sale or purchase",
      description:
        "Deletes a sale or purchase recorded by mistake. Units from a deleted sale go back into the holding. Get transactionId from list_transactions.",
      inputSchema: {
        transactionId: id,
        adjustCashBalance: z
          .boolean()
          .describe(
            "Whether to reverse it in the cash balance. True only if the trade went through it",
          ),
      },
      annotations: REPLACES,
    },
    (input) => run(() => removeTransaction(editor, input)),
  );

  server.registerTool(
    "remove_cash_entry",
    {
      title: "Remove a deposit or withdrawal",
      description:
        "Deletes a deposit or withdrawal and reverses it in the cash balance. Get cashEntryId from list_transactions.",
      inputSchema: { cashEntryId: id },
      annotations: REPLACES,
    },
    ({ cashEntryId }) => run(() => removeCashEntry(editor, cashEntryId)),
  );

  server.registerTool(
    "save_notes",
    {
      title: "Save notes on a holding",
      description:
        "Replaces the reasons to own it (thesis) or the reasons not to (bear case). Read the current notes with list_holdings first, and keep what they don't ask to change.",
      inputSchema: {
        ticker: z.string().min(1).max(20),
        thesis: z.string().max(5000).optional(),
        bearCase: z.string().max(5000).optional(),
      },
      annotations: REPLACES,
    },
    (input) => run(() => saveNotes(editor, input)),
  );

  server.registerTool(
    "list_changes",
    {
      title: "Recent changes",
      description:
        "What connected apps have changed lately, with the changeId needed to undo each.",
      annotations: { ...ADDS, readOnlyHint: true },
    },
    () => run(async () => ({ changes: await recentChanges(editor.userId) })),
  );

  server.registerTool(
    "undo_change",
    {
      title: "Undo a change",
      description:
        "Puts everything back as it was before a change made by a connected app. Changes made on the website itself can't be undone here.",
      inputSchema: { changeId: id },
      annotations: REPLACES,
    },
    ({ changeId }) => run(() => undoChange(editor, changeId)),
  );
}
