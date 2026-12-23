import { toast } from "sonner";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Download, Pencil, PlusCircle, Trash2, Upload } from "lucide-react";
import { TradeChip } from "@/components/TradeChip";
import { AppShell } from "@/components/AppShell";
import { AddHoldingDialog, useRefreshPortfolio } from "@/components/HoldingDialogs";
import {
  DeletePurchaseDialog,
  EditPurchaseDialog,
  type Purchase,
} from "@/components/PurchaseDialogs";
import {
  CashFlowDialog,
  DeleteFlowDialog,
  type Flow,
  SetBalanceDialog,
} from "@/components/CashDialogs";
import { ImportCSVDialog } from "@/components/ImportCSVDialog";
import { deleteTrade, getCashFlows, getTrades, getTransactions } from "@/fns/holdings";
import {
  dirClass,
  fmtDate,
  fmtGBP,
  fmtGBPSigned,
  fmtUnits,
  localToday,
  fmtPrice,
  tradeCurrency,
} from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
  TableNumericCell,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/transactions")({
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData({
        queryKey: ["transactions"],
        queryFn: () => getTransactions(),
      }),
      queryClient.ensureQueryData({
        queryKey: ["cash-flows"],
        queryFn: () => getCashFlows(),
      }),
      queryClient.ensureQueryData({
        queryKey: ["trades"],
        queryFn: () => getTrades(),
      }),
    ]),
  head: () => ({
    meta: [
      { title: "Transactions — StockTracker" },
      {
        name: "description",
        content: "Purchase lots and cash flow — add, edit, delete, import or export.",
      },
    ],
  }),
  component: TransactionsPage,
});

type Tx = Awaited<ReturnType<typeof getTransactions>>[number];
function exportCSV(rows: Tx[]) {
  const cols = [
    "Date",
    "Ticker",
    "Company",
    "Units",
    "Buy price",
    "Currency",
    "Cost (£)",
    "Last price",
    "Value (£)",
    "Gain (£)",
    "Gain (%)",
  ];
  const data = rows.map((r) => [
    r.dateBought,
    r.ticker,
    r.name,
    r.units,
    Number(r.buyPrice.toFixed(6)),
    r.currency,
    r.costGBP.toFixed(2),
    r.lastPrice > 0 ? r.lastPrice.toFixed(2) : "",
    r.lastPrice > 0 ? r.valueGBP.toFixed(2) : "",
    r.lastPrice > 0 ? r.gainGBP.toFixed(2) : "",
    r.lastPrice > 0 ? r.gainPct.toFixed(2) : "",
  ]);
  const csv = [cols, ...data]
    .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `transactions-${localToday()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function TransactionsPage() {
  return (
    <AppShell>
      <div className="mb-8">
        <h1 className="text-4xl font-medium tracking-[-0.02em] text-text-strong">Transactions</h1>
        <p className="mt-2 text-[15px] text-text-muted">
          Everything you’ve bought, sold, paid in and taken out.
        </p>
      </div>

      <CashTab />

      <div className="mt-10">
        <TransactionsTab />
      </div>
    </AppShell>
  );
}

// ─── Transactions tab ─────────────────────────────────────────────────────────

type TradeRow = Awaited<ReturnType<typeof getTrades>>[number];

function TransactionsTab() {
  const refresh = useRefreshPortfolio();
  const { data: transactions = [] } = useQuery({
    queryKey: ["transactions"],
    queryFn: () => getTransactions(),
  });

  const { data: cashData } = useQuery({
    queryKey: ["cash-flows"],
    queryFn: () => getCashFlows(),
  });
  const manualFlows = cashData?.flows ?? [];

  const { data: tradeRows = [] } = useQuery({
    queryKey: ["trades"],
    queryFn: () => getTrades(),
  });

  const [deleteTradeTarget, setDeleteTradeTarget] = useState<TradeRow | null>(null);
  const [editTarget, setEditTarget] = useState<Purchase | null>(null);
  const [deletePurchaseTarget, setDeletePurchaseTarget] = useState<Purchase | null>(null);
  const [deleteFlowTarget, setDeleteFlowTarget] = useState<Flow | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addCashOpen, setAddCashOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const totals = useMemo(() => {
    // Without a price a purchase's value isn't known, so it can't count either way.
    const known = transactions.filter((r) => r.lastPrice > 0);
    const cost = known.reduce((s, r) => s + r.costGBP, 0);
    const value = known.reduce((s, r) => s + r.valueGBP, 0);
    return { cost, value, gain: value - cost };
  }, [transactions]);

  // Trades and cash in one list, newest first.
  const combined = useMemo(() => {
    const tradeItems = tradeRows.map((t) => ({
      kind: "trade" as const,
      date: t.date,
      key: `trade-${t.id}`,
      t,
    }));
    const flowItems = manualFlows.map((f) => ({
      kind: "flow" as const,
      date: f.date,
      key: `flow-${f.id}`,
      f,
    }));
    return [...tradeItems, ...flowItems].sort((a, b) => b.date.localeCompare(a.date));
  }, [tradeRows, manualFlows]);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatCard label="Purchases" value={String(transactions.length)} />
          <StatCard label="Total cost" value={fmtGBP(totals.cost)} />
          <StatCard label="Current value" value={fmtGBP(totals.value)} />
          <StatCard label="Total gain" value={fmtGBPSigned(totals.gain)} tone={totals.gain} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost-line"
            className="border-hairline text-text-muted hover:text-text-strong"
            onClick={() => setImportOpen(true)}
          >
            <Upload className="mr-2 h-4 w-4" />
            Import CSV
          </Button>
          <Button
            variant="ghost-line"
            className="border-hairline text-text-muted hover:text-text-strong"
            onClick={() => exportCSV(transactions)}
            disabled={transactions.length === 0}
          >
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button
            variant="ghost-line"
            className="border-hairline text-text-muted hover:text-text-strong"
            onClick={() => setAddCashOpen(true)}
          >
            <PlusCircle className="mr-2 h-4 w-4" />
            Add cash
          </Button>
          <Button
            variant="ghost-line"
            className="border-hairline text-text-muted hover:text-text-strong"
            onClick={() => setAddOpen(true)}
          >
            <PlusCircle className="mr-2 h-4 w-4" />
            Add holding
          </Button>
        </div>
      </div>

      <Card className="overflow-x-auto">
        <div className="flex items-center justify-between border-b border-hairline px-6 py-3">
          <span className="eyebrow text-text-muted">Transaction history</span>
          <span className="num text-xs text-text-muted">{combined.length} entries</span>
        </div>
        <Table className="min-w-[680px]">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Date</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead className="text-right">Amount (£)</TableHead>
              <TableHead className="pr-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {combined.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="px-6 py-10 text-center text-text-muted">
                  No transactions yet.
                </TableCell>
              </TableRow>
            )}
            {combined.map((row) => {
              if (row.kind === "flow") {
                const f = row.f;
                const isDeposit = f.type === "deposit";
                return (
                  <TableRow key={row.key}>
                    <TableCell className="whitespace-nowrap pl-6 text-sm text-text-muted">
                      {fmtDate(f.date)}
                    </TableCell>
                    <TableCell>
                      <TradeChip type={f.type} />
                    </TableCell>
                    <TableCell className="text-text-muted">
                      {f.note || <span className="opacity-40">—</span>}
                    </TableCell>
                    <TableNumericCell className="text-text-muted">—</TableNumericCell>
                    <TableNumericCell className="text-text-muted">—</TableNumericCell>
                    <TableNumericCell
                      className={`font-medium ${isDeposit ? "text-[var(--up)]" : "text-[var(--down)]"}`}
                    >
                      {isDeposit ? "+" : "−"}
                      {fmtGBP(f.amountGBP)}
                    </TableNumericCell>
                    <TableCell className="pr-4 text-right">
                      <button
                        aria-label="Delete entry"
                        title="Delete"
                        className="ml-auto flex size-9 cursor-pointer items-center justify-center rounded-full text-text-muted transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--down)]"
                        onClick={() => setDeleteFlowTarget(f)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </TableCell>
                  </TableRow>
                );
              }

              // Trade row (buy / sell / deposit / fee stored in DB)
              const tx = row.t;
              const isBuy = tx.type === "buy";
              const isSell = tx.type === "sell";
              const isStockTx = isBuy || isSell;
              const { purchaseId } = tx;
              const currency = tx.currency ?? tradeCurrency(tx);
              const purchase: Purchase | null = purchaseId ? { ...tx, purchaseId, currency } : null;
              return (
                <TableRow key={row.key}>
                  <TableCell className="whitespace-nowrap pl-6 text-sm text-text-muted">
                    {fmtDate(tx.date)}
                  </TableCell>
                  <TableCell>
                    <TradeChip type={tx.type} />
                  </TableCell>
                  <TableCell>
                    {isStockTx ? (
                      <>
                        <span className="font-mono font-medium text-text-strong">{tx.ticker}</span>
                        {tx.name !== tx.ticker && (
                          <span className="ml-2 text-xs text-text-muted">{tx.name}</span>
                        )}
                      </>
                    ) : (
                      <span className="text-text-muted">
                        {tx.type === "deposit" ? "Cash deposit" : "Fee / charge"}
                      </span>
                    )}
                  </TableCell>
                  <TableNumericCell className={isStockTx ? "" : "text-text-muted"}>
                    {isStockTx ? fmtUnits(tx.units) : "—"}
                  </TableNumericCell>
                  <TableNumericCell className={isStockTx ? "" : "text-text-muted"}>
                    {isStockTx ? fmtPrice(tx.price, currency) : "—"}
                  </TableNumericCell>
                  <TableNumericCell
                    className={`font-medium ${isSell ? "text-[var(--up)]" : isBuy ? "" : tx.type === "deposit" ? "text-[var(--up)]" : "text-[var(--down)]"}`}
                  >
                    {isSell || tx.type === "deposit" ? "+" : "−"}
                    {fmtGBP(tx.amountGBP)}
                  </TableNumericCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex items-center justify-end">
                      {purchase && (
                        <button
                          aria-label={`Edit ${tx.name} purchase`}
                          title="Edit"
                          className="flex size-9 cursor-pointer items-center justify-center rounded-full text-text-muted transition-colors hover:bg-[var(--surface-elevated)] hover:text-text-strong"
                          onClick={() => setEditTarget(purchase)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        aria-label="Delete entry"
                        title="Delete"
                        className="flex size-9 cursor-pointer items-center justify-center rounded-full text-text-muted transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--down)]"
                        onClick={() =>
                          purchase ? setDeletePurchaseTarget(purchase) : setDeleteTradeTarget(tx)
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      <AddHoldingDialog open={addOpen} onClose={() => setAddOpen(false)} />
      <CashFlowDialog type={addCashOpen ? "deposit" : null} onClose={() => setAddCashOpen(false)} />
      <ImportCSVDialog open={importOpen} onClose={() => setImportOpen(false)} />
      <DeleteFlowDialog target={deleteFlowTarget} onClose={() => setDeleteFlowTarget(null)} />
      <EditPurchaseDialog target={editTarget} onClose={() => setEditTarget(null)} />
      <DeletePurchaseDialog
        target={deletePurchaseTarget}
        onClose={() => setDeletePurchaseTarget(null)}
      />
      <DeleteTradeDialog
        target={deleteTradeTarget}
        onClose={() => setDeleteTradeTarget(null)}
        onDeleted={refresh}
      />
    </>
  );
}

// ─── Cash tab ─────────────────────────────────────────────────────────────────

function CashTab() {
  const { data } = useQuery({
    queryKey: ["cash-flows"],
    queryFn: () => getCashFlows(),
  });

  const flows = data?.flows ?? [];
  const cashGBP = data?.cashGBP ?? 0;

  const [setBalanceOpen, setSetBalanceOpen] = useState(false);

  const deposits = flows.filter((f) => f.type === "deposit");
  const totalDeposited = deposits.reduce((s, f) => s + f.amountGBP, 0);
  const depositCount = deposits.length;

  const totalWithdrawn = flows
    .filter((f) => f.type === "withdrawal")
    .reduce((s, f) => s + f.amountGBP, 0);
  const withdrawalCount = flows.filter((f) => f.type === "withdrawal").length;

  return (
    <>
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-sm border border-hairline bg-surface p-6">
          <div className="text-[13px] text-text-muted">Available cash</div>
          <div
            className={`num mt-2 text-4xl font-medium ${cashGBP >= 0 ? "text-text-strong" : "text-[var(--down)]"}`}
          >
            {fmtGBP(cashGBP)}
          </div>
          <Button
            size="sm"
            variant="ghost-line"
            className="mt-4"
            onClick={() => setSetBalanceOpen(true)}
          >
            Set balance manually
          </Button>
        </div>

        <div className="rounded-sm border border-hairline bg-surface p-6">
          <div className="text-[13px] text-text-muted">Total deposited</div>
          <div className="num mt-2 text-2xl font-semibold text-[var(--up)]">
            {fmtGBP(totalDeposited)}
          </div>
          <div className="mt-1 text-xs text-text-muted">
            {depositCount} transaction{depositCount !== 1 ? "s" : ""}
          </div>
        </div>

        <div className="rounded-sm border border-hairline bg-surface p-6">
          <div className="text-[13px] text-text-muted">Total withdrawn</div>
          <div className="num mt-2 text-2xl font-semibold text-[var(--down)]">
            {fmtGBP(totalWithdrawn)}
          </div>
          <div className="mt-1 text-xs text-text-muted">
            {withdrawalCount} transaction{withdrawalCount !== 1 ? "s" : ""}
          </div>
        </div>
      </div>

      <SetBalanceDialog
        open={setBalanceOpen}
        currentBalance={cashGBP}
        onClose={() => setSetBalanceOpen(false)}
      />
    </>
  );
}

// ─── Stat card ────────────────────────────────────────────────────────────────

function StatCard({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div className="flex h-9 items-center gap-2 rounded-lg border border-hairline bg-surface px-3">
      <span className="text-xs text-text-muted">{label}</span>
      <span
        className={`num text-sm font-semibold ${tone !== undefined ? dirClass(tone) : "text-text-strong"}`}
      >
        {value}
      </span>
    </div>
  );
}

// ─── Delete trade dialog ──────────────────────────────────────────────────────

function DeleteTradeDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: TradeRow | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { mutate, isPending } = useMutation({
    mutationFn: (id: number) => deleteTrade({ data: { id } }),
    onError: () => toast.error("That didn't work. Please try again."),
    onSuccess: () => {
      onDeleted();
      onClose();
    },
  });

  return (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="border-hairline bg-[var(--surface-card)] text-text-strong">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this record?</AlertDialogTitle>
          <AlertDialogDescription className="text-text-muted">
            Remove the <span className="font-semibold text-text-strong">{target?.type}</span> of{" "}
            <span className="font-semibold text-text-strong">{fmtGBP(target?.amountGBP ?? 0)}</span>{" "}
            on{" "}
            <span className="font-semibold text-text-strong">
              {target ? fmtDate(target.date) : ""}
            </span>{" "}
            from this list. Your holdings and cash stay as they are
            {target?.type === "buy" && ", because some or all of it has been sold or removed since"}
            .
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            onClick={onClose}
            className="border-hairline bg-transparent text-text-muted hover:bg-canvas sm:mt-0"
          >
            Cancel
          </AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => target && mutate(target.id)}
            disabled={isPending}
          >
            {isPending ? "Deleting…" : "Delete"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
