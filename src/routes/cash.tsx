import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Trash2 } from "lucide-react";
import { TradeChip } from "@/components/TradeChip";
import { AppShell } from "@/components/AppShell";
import {
  CashFlowDialog,
  DeleteFlowDialog,
  type Flow,
  SetBalanceDialog,
} from "@/components/CashDialogs";
import { getCashFlows } from "@/fns/holdings";
import { fmtDate, fmtGBP } from "@/lib/format";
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
export const Route = createFileRoute("/cash")({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData({
      queryKey: ["cash-flows"],
      queryFn: () => getCashFlows(),
    }),
  head: () => ({
    meta: [
      { title: "Cash — StockTracker" },
      { name: "description", content: "Manage cash deposits and withdrawals." },
    ],
  }),
  component: CashPage,
});

function CashPage() {
  const { data } = useQuery({
    queryKey: ["cash-flows"],
    queryFn: () => getCashFlows(),
  });

  const flows = data?.flows ?? [];
  const cashGBP = data?.cashGBP ?? 0;

  const [adding, setAdding] = useState<Flow["type"] | null>(null);
  const [setBalanceOpen, setSetBalanceOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Flow | null>(null);

  const totalDeposited = flows
    .filter((f) => f.type === "deposit")
    .reduce((s, f) => s + f.amountGBP, 0);
  const totalWithdrawn = flows
    .filter((f) => f.type === "withdrawal")
    .reduce((s, f) => s + f.amountGBP, 0);

  return (
    <AppShell>
      {/* Page header */}
      <div className="mb-8">
        <h1 className="text-4xl font-medium tracking-[-0.02em] text-text-strong">Cash</h1>
        <p className="mt-2 text-[15px] text-text-muted">
          What you’ve paid in, taken out, and have left to invest.
        </p>
      </div>

      {/* Balance stat block — dark band */}
      <div className="mb-8 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="rounded-sm border border-hairline bg-surface p-8">
          <p className="eyebrow">Available balance</p>
          <div
            className={`num mt-3 text-5xl font-medium tracking-[-0.02em] ${
              cashGBP >= 0 ? "text-text-strong" : "text-[var(--down)]"
            }`}
          >
            {fmtGBP(cashGBP)}
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Button variant="default" onClick={() => setAdding("deposit")}>
              <ArrowDownCircle className="mr-1.5 h-4 w-4" />
              Deposit
            </Button>
            <Button variant="ghost-line" onClick={() => setAdding("withdrawal")}>
              <ArrowUpCircle className="mr-1.5 h-4 w-4" />
              Withdraw
            </Button>
            <button
              onClick={() => setSetBalanceOpen(true)}
              className="ml-2 text-[15px] font-medium text-text-muted underline-offset-4 transition-colors hover:text-text-strong hover:underline"
            >
              Set manually
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <Card className="flex items-center justify-between p-5">
            <div>
              <p className="eyebrow text-text-muted">Total deposited</p>
              <div className="mt-1 text-xs text-text-muted">
                {flows.filter((f) => f.type === "deposit").length} transaction
                {flows.filter((f) => f.type === "deposit").length !== 1 ? "s" : ""}
              </div>
            </div>
            <div className="num text-2xl font-medium text-[var(--up)]">
              {fmtGBP(totalDeposited)}
            </div>
          </Card>
          <Card className="flex items-center justify-between p-5">
            <div>
              <p className="eyebrow text-text-muted">Total withdrawn</p>
              <div className="mt-1 text-xs text-text-muted">
                {flows.filter((f) => f.type === "withdrawal").length} transaction
                {flows.filter((f) => f.type === "withdrawal").length !== 1 ? "s" : ""}
              </div>
            </div>
            <div className="num text-2xl font-medium text-[var(--down)]">
              {fmtGBP(totalWithdrawn)}
            </div>
          </Card>
        </div>
      </div>

      {/* Transaction history table */}
      <Card className="overflow-x-auto">
        <div className="flex items-center justify-between border-b border-hairline px-6 py-3">
          <span className="eyebrow text-text-muted">Transaction history</span>
          <span className="num text-xs text-text-muted">{flows.length} entries</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Date</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Note</TableHead>
              <TableHead className="pr-6 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {flows.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="px-6 py-10 text-center text-text-muted">
                  No transactions yet. Use Deposit or Withdraw to get started.
                </TableCell>
              </TableRow>
            )}
            {flows.map((f) => (
              <TableRow key={f.id}>
                <TableCell className="whitespace-nowrap pl-6 text-sm text-text-muted">
                  {fmtDate(f.date)}
                </TableCell>
                <TableCell>
                  <TradeChip type={f.type} />
                </TableCell>
                <TableNumericCell
                  className={`font-medium ${
                    f.type === "deposit" ? "text-[var(--up)]" : "text-[var(--down)]"
                  }`}
                >
                  {f.type === "deposit" ? "+" : "−"}
                  {fmtGBP(f.amountGBP)}
                </TableNumericCell>
                <TableCell className="max-w-[260px] truncate text-text-muted">
                  {f.note || <span className="opacity-40">—</span>}
                </TableCell>
                <TableCell className="pr-6 text-right">
                  <button
                    title="Delete"
                    aria-label={`Delete ${f.type} of ${fmtGBP(f.amountGBP)}`}
                    className="ml-auto flex size-9 cursor-pointer items-center justify-center rounded-full text-text-muted transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--down)]"
                    onClick={() => setDeleteTarget(f)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <CashFlowDialog type={adding} onClose={() => setAdding(null)} />
      <DeleteFlowDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} />
      <SetBalanceDialog
        open={setBalanceOpen}
        currentBalance={cashGBP}
        onClose={() => setSetBalanceOpen(false)}
      />
    </AppShell>
  );
}
