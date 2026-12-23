import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Field, type TradeTarget, useRefreshPortfolio } from "@/components/HoldingDialogs";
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
import { undoAppChange } from "@/fns/connections";
import {
  correctTransaction,
  getCashFlows,
  getHoldingCost,
  getPriceForDate,
  removeHolding,
  removeTransaction,
} from "@/fns/holdings";
import { fmtDate, fmtGBP, fmtPrice, fmtUnits, localToday, priceUnit } from "@/lib/format";

export type EditableTrade = {
  id: number;
  type: "buy" | "sell";
  ticker: string;
  name: string;
  units: number;
  price: number;
  amountGBP: number;
  date: string;
  currency: string;
  /** Null for sales, and for purchases saved before we asked. */
  paidFromCash: boolean | null;
  /** False when changing it can't change what's owned, only the list. */
  linked: boolean;
};

/** Says a change was saved, with a button to take it back. */
export function useSavedToast() {
  const refresh = useRefreshPortfolio();
  return (message: string, changeId: number) => {
    refresh();
    toast.success(message, {
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: async () => {
          const result = await undoAppChange({ data: { changeId } }).catch(() => null);
          if (!result) return void toast.error("That didn't work. Please try again.");
          if (result.problem) return void toast.error(result.problem);
          refresh();
          toast.success("Undone");
        },
      },
    });
  };
}

/**
 * Whether to move the cash balance by `change` too. Purchases saved before we kept how they were
 * paid for start ticked for anyone who tracks cash here. It always shows what it will do.
 */
export function useCashFix(change: number, paidFromCash: boolean | null) {
  const { data } = useQuery({ queryKey: ["cash-flows"], queryFn: () => getCashFlows() });
  const cash = data?.cashGBP ?? 0;
  const [choice, setChoice] = useState<boolean | null>(null);
  const tracksCash = Math.abs(cash) >= 0.005 || (data?.flows.length ?? 0) > 0;
  const moveCash = choice ?? paidFromCash ?? tracksCash;
  const control =
    Math.abs(change) >= 0.005 ? (
      <label className="flex cursor-pointer items-start gap-2.5 text-left text-[13px] text-text-body">
        <input
          type="checkbox"
          checked={moveCash}
          onChange={(e) => setChoice(e.target.checked)}
          className="mt-0.5 size-4 accent-[var(--primary)]"
        />
        <span>
          {change > 0 ? "Put " : "Take "}
          <span className="num font-medium">{fmtGBP(Math.abs(change))}</span>
          {change > 0 ? " into my cash balance" : " from my cash balance"}
          <span className="block text-text-muted">
            {moveCash
              ? `It goes from ${fmtGBP(cash)} to ${fmtGBP(cash + change)}.`
              : `It stays at ${fmtGBP(cash)}.`}
          </span>
        </span>
      </label>
    ) : null;
  return { moveCash, control };
}

// ─── Edit ────────────────────────────────────────────────────────────────────

export function EditTradeDialog({
  target,
  onClose,
}: {
  target: EditableTrade | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        onPointerDownOutside={stay}
        className="max-h-[calc(100dvh-1rem)] max-w-sm overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong"
      >
        {target && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6">
                Edit {target.type === "buy" ? "purchase" : "sale"}
              </DialogTitle>
              <DialogDescription>
                {target.name}, {target.ticker}
              </DialogDescription>
            </DialogHeader>
            <EditForm key={target.id} target={target} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ListOnly() {
  return (
    <p className="text-left text-[13px] text-text-muted">
      Your other records for this share don&rsquo;t add up to what you hold. This only changes the
      list. Your holdings and cash stay the same.
    </p>
  );
}

/** A stray click outside a form shouldn't throw away what was typed. Cancel and Escape still close it. */
const stay = (e: Event) => e.preventDefault();
const inputCls = "border-hairline bg-canvas text-text-strong";
const today = localToday;

function EditForm({ target, onClose }: { target: EditableTrade; onClose: () => void }) {
  const saved = useSavedToast();
  const shownPrice = String(Number(target.price.toFixed(4)));
  const [units, setUnits] = useState(String(target.units));
  const [price, setPrice] = useState(shownPrice);
  const [date, setDate] = useState(target.date);
  const [errors, setErrors] = useState<
    Partial<Record<"units" | "price" | "date" | "form", string>>
  >({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const u = parseFloat(units);
  const moved = date !== target.date && !!date && date <= today();
  const { data: day } = useQuery({
    queryKey: ["price-for-date", target.ticker, date],
    queryFn: () => getPriceForDate({ data: { ticker: target.ticker, date } }),
    enabled: moved,
    staleTime: 60_000,
  });
  // An untouched price keeps all its decimals.
  const newPrice = price === shownPrice ? target.price : parseFloat(price);
  // A new date is saved at that day's exchange rate, so show that one.
  const rate = moved ? (day?.rate ?? 0) : target.amountGBP / (target.units * target.price);
  const total = u * newPrice * rate;
  const more = total > 0 ? total - target.amountGBP : 0;
  const { moveCash, control } = useCashFix(
    target.type === "sell" ? more : -more,
    target.paidFromCash,
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const next: typeof errors = {};
    if (!(u > 0)) next.units = "Enter a number above zero.";
    if (!(newPrice > 0)) next.price = "Enter a price above zero.";
    if (!date) next.date = "Enter a date.";
    else if (date > today()) next.date = "This date is in the future.";
    setErrors(next);
    if (Object.keys(next).length) return;
    if (u === target.units && newPrice === target.price && date === target.date) return onClose();

    busy.current = true;
    setSaving(true);
    try {
      const { problem, changeId } = await correctTransaction({
        data: {
          transactionId: target.id,
          units: u,
          date,
          ...(newPrice !== target.price ? { price: newPrice, priceCurrency: target.currency } : {}),
          adjustCashBalance: moveCash && target.linked,
        },
      });
      if (problem || !changeId) return setErrors({ form: problem ?? undefined });
      saved(target.type === "buy" ? "Purchase changed" : "Sale changed", changeId);
      onClose();
    } catch {
      setErrors({ form: "That didn't save. Please try again." });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="space-y-4">
        <Field label="Units" error={errors.units}>
          {(f) => (
            <Input
              {...f}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={units}
              onChange={(e) => setUnits(e.target.value)}
              className={inputCls}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Price per unit (${priceUnit(target.currency)})`} error={errors.price}>
            {(f) => (
              <Input
                {...f}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={inputCls}
              />
            )}
          </Field>
          <Field label={target.type === "buy" ? "Date bought" : "Date sold"} error={errors.date}>
            {(f) => (
              <Input
                {...f}
                type="date"
                max={today()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={inputCls}
              />
            )}
          </Field>
        </div>
        {target.linked ? control : <ListOnly />}
        {errors.form && (
          <p role="alert" className="text-[13px] text-[var(--down)]">
            {errors.form}
          </p>
        )}
      </div>
      <DialogFooter className="mt-6 gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ─── Delete ──────────────────────────────────────────────────────────────────

export function DeleteTradeDialog({
  target,
  onClose,
}: {
  target: EditableTrade | null;
  onClose: () => void;
}) {
  return (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="border-hairline bg-[var(--surface-card)] text-text-strong">
        {target && <DeleteBody key={target.id} target={target} onClose={onClose} />}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteBody({ target, onClose }: { target: EditableTrade; onClose: () => void }) {
  const saved = useSavedToast();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { moveCash, control } = useCashFix(
    target.type === "buy" ? target.amountGBP : -target.amountGBP,
    target.paidFromCash,
  );

  async function handleDelete() {
    if (saving) return;
    setSaving(true);
    try {
      const result = await removeTransaction({
        data: { transactionId: target.id, adjustCashBalance: moveCash && target.linked },
      });
      if (result.problem || !result.changeId) return setProblem(result.problem ?? null);
      const { changeId } = result;
      saved(target.type === "buy" ? "Purchase deleted" : "Sale deleted", changeId);
      onClose();
    } catch {
      toast.error("That didn't work. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          Delete this {target.type === "buy" ? "purchase" : "sale"}?
        </AlertDialogTitle>
        <AlertDialogDescription className="leading-relaxed text-text-muted">
          {fmtUnits(target.units)} {target.name} at {fmtPrice(target.price, target.currency)},{" "}
          {target.type === "buy" ? "bought" : "sold"} {fmtDate(target.date)}.
          {target.linked &&
            (target.type === "buy"
              ? " The units come out of your holdings too."
              : " The units go back into your holdings.")}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {target.linked ? control : <ListOnly />}
      {problem && (
        <p role="alert" className="text-left text-[13px] text-[var(--down)]">
          {problem}
        </p>
      )}
      <AlertDialogFooter className="gap-2">
        <AlertDialogCancel className="sm:mt-0">Cancel</AlertDialogCancel>
        <Button variant="destructive" onClick={handleDelete} disabled={saving}>
          {saving ? "Deleting…" : "Delete"}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

// ─── Remove a whole holding ──────────────────────────────────────────────────

export function RemoveHoldingDialog({
  target,
  onClose,
  onSell,
}: {
  target: TradeTarget | null;
  onClose: () => void;
  onSell: (target: TradeTarget) => void;
}) {
  return (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="border-hairline bg-[var(--surface-card)] text-text-strong">
        {target && (
          <RemoveBody key={target.ticker} target={target} onClose={onClose} onSell={onSell} />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RemoveBody({
  target,
  onClose,
  onSell,
}: {
  target: TradeTarget;
  onClose: () => void;
  onSell: (target: TradeTarget) => void;
}) {
  const saved = useSavedToast();
  const [saving, setSaving] = useState(false);
  const { data } = useQuery({
    queryKey: ["holding-cost", target.ticker],
    queryFn: () => getHoldingCost({ data: { ticker: target.ticker } }),
  });
  const { moveCash, control } = useCashFix(data?.costGBP ?? 0, data?.paidFromCash ?? null);

  async function handleRemove() {
    if (saving) return;
    setSaving(true);
    try {
      const { problem, changeId } = await removeHolding({
        data: { ticker: target.ticker, returnToCashBalance: moveCash },
      });
      if (problem || !changeId) return void toast.error(problem);
      saved(`${target.name} removed`, changeId);
      onClose();
    } catch {
      toast.error("That didn't work. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Remove {target.name}?</AlertDialogTitle>
        <AlertDialogDescription className="leading-relaxed text-text-muted">
          Use this for something added by mistake. If you sold it, record a sale instead. All{" "}
          {fmtUnits(target.units)} units go, and so do their purchases in Transactions.
          {data?.partSold && " The shares you\u2019ve already sold stay there, with their sales."}
          {data &&
            !data.linked &&
            " Some lines for it may stay, because they don\u2019t match what you hold."}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {control}
      <AlertDialogFooter className="gap-2">
        <AlertDialogCancel className="sm:mt-0">Cancel</AlertDialogCancel>
        <Button
          variant="ghost-line"
          onClick={() => {
            onSell({ ...target, mode: "sell" });
            onClose();
          }}
        >
          Record a sale
        </Button>
        <Button variant="destructive" onClick={handleRemove} disabled={saving || !data}>
          {saving ? "Removing…" : "Remove"}
        </Button>
      </AlertDialogFooter>
    </>
  );
}
