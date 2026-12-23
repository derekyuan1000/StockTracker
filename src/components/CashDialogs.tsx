import { useMutation } from "@tanstack/react-query";
import { ArrowDownCircle, ArrowUpCircle } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Field, useRefreshPortfolio } from "@/components/HoldingDialogs";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { addCashFlow, deleteCashFlow, type getCashFlows, setCashBalance } from "@/fns/holdings";
import { fmtDate, fmtGBP, localToday } from "@/lib/format";

export type Flow = Awaited<ReturnType<typeof getCashFlows>>["flows"][number];
type FlowType = Flow["type"];

const FAILED = "That didn't save. Please try again.";
const inputCls = "border-hairline bg-canvas text-text-strong";
const contentCls =
  "max-h-[calc(100dvh-1rem)] max-w-sm overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong";

function FormError({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-[13px] text-[var(--down)]">
      {children}
    </p>
  );
}

// ─── Deposit or withdraw ─────────────────────────────────────────────────────

/** `type` is what it opens on, or null when it's closed. */
export function CashFlowDialog({ type, onClose }: { type: FlowType | null; onClose: () => void }) {
  return (
    <Dialog open={!!type} onOpenChange={(o) => !o && onClose()}>
      <DialogContent onPointerDownOutside={(e) => e.preventDefault()} className={contentCls}>
        <DialogHeader>
          <DialogTitle>Add cash</DialogTitle>
          <DialogDescription>Money you&rsquo;ve paid in or taken out.</DialogDescription>
        </DialogHeader>
        {type && <CashFlowForm initialType={type} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function CashFlowForm({ initialType, onClose }: { initialType: FlowType; onClose: () => void }) {
  const refresh = useRefreshPortfolio();
  const [type, setType] = useState(initialType);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(localToday);
  const [errors, setErrors] = useState<{ amount?: string; date?: string; form?: string }>({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const a = parseFloat(amount);
    const next: typeof errors = {};
    if (!(a > 0)) next.amount = "Enter an amount above zero.";
    if (!date) next.date = "Enter a date.";
    else if (date > localToday()) next.date = "This date is in the future.";
    setErrors(next);
    if (Object.keys(next).length) return;

    busy.current = true;
    setSaving(true);
    try {
      const { problem } = await addCashFlow({
        data: { type, amountGBP: a, note: note.trim(), date },
      });
      if (problem) return setErrors({ form: problem });
      refresh();
      toast.success(`${fmtGBP(a)} ${type === "deposit" ? "paid in" : "taken out"}`);
      onClose();
    } catch {
      setErrors({ form: FAILED });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="mb-4 flex gap-1 rounded-full border border-hairline p-1">
        {(["deposit", "withdrawal"] as const).map((t) => {
          const Icon = t === "deposit" ? ArrowDownCircle : ArrowUpCircle;
          return (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full py-1.5 text-sm font-medium transition-colors ${
                type === t
                  ? "bg-[var(--primary)] text-[var(--on-primary)]"
                  : "text-text-muted hover:text-text-strong"
              }`}
            >
              <Icon className="size-4" />
              {t === "deposit" ? "Deposit" : "Withdraw"}
            </button>
          );
        })}
      </div>
      <div className="space-y-4">
        <Field label="Amount (£)" error={errors.amount}>
          {(f) => (
            <Input
              {...f}
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={inputCls}
              autoFocus
            />
          )}
        </Field>
        <Field label="Date" error={errors.date}>
          {(f) => (
            <Input
              {...f}
              type="date"
              max={localToday()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
            />
          )}
        </Field>
        <Field label="Note (optional)">
          {(f) => (
            <Input
              {...f}
              maxLength={200}
              placeholder="e.g. Monthly savings"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={inputCls}
            />
          )}
        </Field>
        <FormError>{errors.form}</FormError>
      </div>
      <DialogFooter className="mt-6 gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : type === "deposit" ? "Deposit" : "Withdraw"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ─── Set the balance ─────────────────────────────────────────────────────────

export function SetBalanceDialog({
  open,
  currentBalance,
  onClose,
}: {
  open: boolean;
  currentBalance: number;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent onPointerDownOutside={(e) => e.preventDefault()} className={contentCls}>
        <DialogHeader>
          <DialogTitle>Set cash balance</DialogTitle>
          <DialogDescription>
            Use this if the balance here doesn&rsquo;t match your account. It doesn&rsquo;t add a
            deposit or withdrawal.
          </DialogDescription>
        </DialogHeader>
        {/* Made again each time it opens, so it always starts on the current balance. */}
        {open && <SetBalanceForm currentBalance={currentBalance} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function SetBalanceForm({
  currentBalance,
  onClose,
}: {
  currentBalance: number;
  onClose: () => void;
}) {
  const refresh = useRefreshPortfolio();
  const [amount, setAmount] = useState(currentBalance.toFixed(2));
  const [error, setError] = useState("");
  const { mutate, isPending } = useMutation({
    mutationFn: (amountGBP: number) => setCashBalance({ data: { amountGBP } }),
    onSuccess: (_, amountGBP) => {
      refresh();
      toast.success(`Balance set to ${fmtGBP(amountGBP)}`);
      onClose();
    },
    onError: () => setError(FAILED),
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const a = parseFloat(amount);
        if (!Number.isFinite(a)) return setError("Enter an amount.");
        setError("");
        if (!isPending) mutate(a);
      }}
    >
      <Field label="New balance (£)" error={error}>
        {(f) => (
          <Input
            {...f}
            type="number"
            inputMode="decimal"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={inputCls}
            autoFocus
          />
        )}
      </Field>
      <DialogFooter className="mt-6 gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending ? "Saving…" : "Set balance"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ─── Delete ──────────────────────────────────────────────────────────────────

export function DeleteFlowDialog({
  target,
  onClose,
}: {
  target: Flow | null;
  onClose: () => void;
}) {
  const refresh = useRefreshPortfolio();
  const { mutate, isPending } = useMutation({
    mutationFn: (id: number) => deleteCashFlow({ data: { id } }),
    onSuccess: ({ problem }) => {
      refresh();
      if (problem) toast.error(problem);
      else toast.success(target?.type === "deposit" ? "Deposit deleted" : "Withdrawal deleted");
      onClose();
    },
    onError: () => toast.error("That didn't work. Please try again."),
  });

  return (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="border-hairline bg-[var(--surface-card)] text-text-strong">
        {target && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this {target.type}?</AlertDialogTitle>
              <AlertDialogDescription className="leading-relaxed text-text-muted">
                {fmtGBP(target.amountGBP)} on {fmtDate(target.date)}. Your cash balance goes{" "}
                {target.type === "deposit" ? "down" : "up"} by the same amount.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2">
              <AlertDialogCancel className="sm:mt-0">Cancel</AlertDialogCancel>
              <Button variant="destructive" onClick={() => mutate(target.id)} disabled={isPending}>
                {isPending ? "Deleting…" : "Delete"}
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
