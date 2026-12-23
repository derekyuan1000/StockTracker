import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  addHolding,
  addLot,
  deleteHolding,
  getCashFlows,
  getPriceForDate,
  searchTicker,
  sellUnits,
} from "@/fns/holdings";
import { fmtGBP, fmtPrice, fmtUnits, priceUnit } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const today = () => new Date().toISOString().slice(0, 10);

/** Everything a trade can change on screen. */
export function useRefreshPortfolio() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of [
      "portfolio",
      "portfolio-history",
      "portfolio-returns",
      "benchmark",
      "transactions",
      "trades",
      "cash-flows",
      "analysis",
    ]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  children: (props: {
    id: string;
    "aria-invalid"?: boolean;
    "aria-describedby"?: string;
  }) => React.ReactNode;
}) {
  const id = useId();
  const note = error || hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-text-body">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": note ? `${id}-note` : undefined,
      })}
      {note && (
        <p
          id={`${id}-note`}
          role={error ? "alert" : undefined}
          className={`mt-1.5 text-[13px] ${error ? "text-[var(--down)]" : "text-text-muted"}`}
        >
          {note}
        </p>
      )}
    </div>
  );
}

const inputCls = "border-hairline bg-canvas text-text-strong";

/** Lets a buyer say whether the money came out of the cash tracked here. */
function useCashChoice(total: number) {
  const { data } = useQuery({ queryKey: ["cash-flows"], queryFn: () => getCashFlows() });
  const cash = data?.cashGBP ?? 0;
  const [choice, setChoice] = useState<boolean | null>(null);
  const fromCash = choice ?? (cash > 0 && cash >= (total || 0));
  const control = (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-text-body">
      <input
        type="checkbox"
        checked={fromCash}
        onChange={(e) => setChoice(e.target.checked)}
        className="mt-0.5 size-4 accent-[var(--primary)]"
      />
      <span>
        Take {total > 0 ? <span className="num font-medium">{fmtGBP(total)}</span> : "the cost"}{" "}
        from my cash balance
        <span className="block text-text-muted">You have {fmtGBP(cash)} in cash here.</span>
      </span>
    </label>
  );
  return { fromCash, control };
}

// ─── Add holding ─────────────────────────────────────────────────────────────

type Errors = Partial<Record<"ticker" | "units" | "date" | "price" | "form", string>>;

export function AddHoldingDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] max-w-sm overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong">
        <DialogHeader>
          <DialogTitle>Add holding</DialogTitle>
          <DialogDescription>Something you already own, or have just bought.</DialogDescription>
        </DialogHeader>
        {open && <AddHoldingForm onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function AddHoldingForm({ onClose }: { onClose: () => void }) {
  const refresh = useRefreshPortfolio();
  const listId = useId();
  const [ticker, setTicker] = useState("");
  const [name, setName] = useState("");
  const [units, setUnits] = useState("");
  const [date, setDate] = useState(today);
  const [ownPrice, setOwnPrice] = useState<string | null>(null);
  const [lookup, setLookup] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => setLookup(ticker.trim()), 300);
    return () => clearTimeout(t);
  }, [ticker]);

  const { data: found = [] } = useQuery({
    queryKey: ["ticker-search", lookup],
    queryFn: () => searchTicker({ data: { query: lookup } }),
    enabled: lookup.length > 0 && listOpen,
    staleTime: 30_000,
  });
  const options = listOpen && ticker.trim() ? found.slice(0, 8) : [];

  const symbol = lookup.toUpperCase();
  const canPrice = symbol.length > 0 && symbol.length <= 20 && !!date && date <= today();
  const { data: auto, isFetching } = useQuery({
    queryKey: ["price-for-date", symbol, date],
    queryFn: () => getPriceForDate({ data: { ticker: symbol, date } }),
    enabled: canPrice && !listOpen,
    staleTime: 60_000,
  });
  const settled = !isFetching && symbol === ticker.trim().toUpperCase();
  const known = settled && !!auto?.price;
  const currency = known ? auto.currency : undefined;
  const price = ownPrice ?? (known ? auto.price.toFixed(2) : "");
  const total = parseFloat(units) * parseFloat(price) * (auto?.rate ?? 0);
  const { fromCash, control } = useCashChoice(total);
  const ratio = known && ownPrice !== null ? parseFloat(ownPrice) / auto.price : 1;
  const oddPrice = ratio > 20 || (ratio > 0 && ratio < 0.05);

  function pick(s: { ticker: string; name: string }) {
    setTicker(s.ticker);
    setLookup(s.ticker);
    setName(s.name);
    setListOpen(false);
    setActive(-1);
    setErrors((e) => ({ ...e, ticker: undefined }));
  }

  function onTickerKey(e: React.KeyboardEvent) {
    if (!options.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + step + options.length) % options.length);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setListOpen(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const u = parseFloat(units);
    const p = parseFloat(price);
    const next: Errors = {};
    if (!ticker.trim()) next.ticker = "Choose a company or fund.";
    else if (settled && canPrice && auto && !auto.price && ownPrice === null)
      next.ticker = "We can't find this one. Pick it from the list, or type the price yourself.";
    if (!(u > 0)) next.units = "Enter how many you own.";
    if (!date) next.date = "Enter the date you bought it.";
    else if (date > today()) next.date = "This date is in the future.";
    if (ownPrice !== null && !(p > 0)) next.price = "Enter a price above zero.";
    setErrors(next);
    if (Object.keys(next).length) return;

    busy.current = true;
    setSaving(true);
    try {
      const symbolNow = ticker.trim().toUpperCase();
      await addHolding({
        data: {
          ticker: symbolNow,
          units: u,
          dateBought: date,
          ...(ownPrice !== null ? { price: p } : {}),
          bucket: symbolNow.startsWith("0P") ? "Fund" : "Stock",
          allocTarget: 0,
          deductCash: fromCash,
        },
      });
      refresh();
      toast.success(`${name || symbolNow} added`);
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
        <div className="relative">
          <Field label="Company or fund" error={errors.ticker} hint={listOpen ? undefined : name}>
            {(p) => (
              <Input
                {...p}
                role="combobox"
                aria-expanded={options.length > 0}
                aria-controls={listId}
                aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                autoComplete="off"
                autoCapitalize="none"
                placeholder="Name or ticker, e.g. Tesco"
                value={ticker}
                onChange={(e) => {
                  setTicker(e.target.value);
                  setErrors((x) => ({ ...x, ticker: undefined }));
                  setName("");
                  setOwnPrice(null);
                  setListOpen(true);
                  setActive(-1);
                }}
                onKeyDown={onTickerKey}
                onBlur={() => setListOpen(false)}
                className={inputCls}
              />
            )}
          </Field>
          {options.length > 0 && (
            <ul
              id={listId}
              role="listbox"
              aria-label="Matches"
              className="absolute inset-x-0 top-[3.9rem] z-50 max-h-56 overflow-auto rounded-sm border border-hairline bg-[var(--surface-card)] py-1 shadow-lg"
            >
              {options.map((s, i) => (
                <li
                  key={s.ticker}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(s);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2.5 text-sm ${i === active ? "bg-[var(--surface-elevated)]" : ""}`}
                >
                  <span className="truncate text-text-strong">{s.name}</span>
                  <span className="shrink-0 text-[13px] text-text-muted">{s.ticker}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Units" error={errors.units}>
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder="0"
                value={units}
                onChange={(e) => {
                  setUnits(e.target.value);
                  setErrors((x) => ({ ...x, units: undefined }));
                }}
                className={inputCls}
              />
            )}
          </Field>
          <Field label="Date bought" error={errors.date}>
            {(p) => (
              <Input
                {...p}
                type="date"
                max={today()}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setErrors((x) => ({ ...x, date: undefined }));
                }}
                className={inputCls}
              />
            )}
          </Field>
        </div>

        <Field
          label={currency ? `Price per unit (${priceUnit(currency)})` : "Price per unit"}
          error={errors.price}
          hint={
            ownPrice !== null ? (
              known ? (
                <>
                  {oddPrice && (
                    <span className="mb-1.5 block text-[var(--down)]">
                      That&rsquo;s a long way from the closing price. This box is in{" "}
                      {{ GBp: "pence", GBP: "pounds", USD: "dollars", EUR: "euros" }[
                        currency ?? "GBp"
                      ] ?? currency}
                      .
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setOwnPrice(null)}
                    className="inline-flex items-center gap-1.5 text-text-strong underline underline-offset-4"
                  >
                    <RotateCcw className="size-3" />
                    Use the closing price, {fmtPrice(auto.price, auto.currency)}
                  </button>
                </>
              ) : undefined
            ) : isFetching ? (
              "Looking up the price…"
            ) : known ? (
              "Closing price that day. Change it if you paid something else."
            ) : (
              "Filled in once you pick a company and date."
            )
          }
        >
          {(p) => (
            <div className="relative">
              <Input
                {...p}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={price}
                onChange={(e) => {
                  setOwnPrice(e.target.value);
                  setErrors((x) => ({ ...x, price: undefined }));
                }}
                className={inputCls}
              />
              {isFetching && (
                <Loader2 className="absolute right-3 top-2.5 size-4 animate-spin text-text-muted" />
              )}
            </div>
          )}
        </Field>

        {control}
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
          {saving ? "Adding…" : "Add holding"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ─── Buy more / sell ─────────────────────────────────────────────────────────

export type TradeTarget = {
  ticker: string;
  name: string;
  units: number;
  lastPrice: number;
  currency: string;
  fxToGBP?: number;
  mode: "buy" | "sell";
};

export function TradeDialog({
  target,
  onClose,
}: {
  target: TradeTarget | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] max-w-sm overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong">
        {target && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6">{target.name}</DialogTitle>
              <DialogDescription>
                You own {fmtUnits(target.units)} units of {target.ticker}.
              </DialogDescription>
            </DialogHeader>
            <TradeForm key={target.ticker} target={target} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TradeForm({ target, onClose }: { target: TradeTarget; onClose: () => void }) {
  const refresh = useRefreshPortfolio();
  const [mode, setMode] = useState(target.mode);
  const [units, setUnits] = useState("");
  const [price, setPrice] = useState(target.lastPrice > 0 ? target.lastPrice.toFixed(2) : "");
  const [date, setDate] = useState(today);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const u = parseFloat(units);
  const p = parseFloat(price);
  const rate = target.fxToGBP ?? (target.currency === "GBp" ? 1 / 100 : 1);
  const total = u * p * rate;
  const buying = mode === "buy";
  const { fromCash, control } = useCashChoice(total);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const next: Errors = {};
    if (!(u > 0)) next.units = "Enter a number above zero.";
    else if (!buying && u > target.units) next.units = `You own ${fmtUnits(target.units)}.`;
    if (!(p > 0)) next.price = "Enter a price above zero.";
    if (!date) next.date = "Enter a date.";
    else if (date > today()) next.date = "This date is in the future.";
    setErrors(next);
    if (Object.keys(next).length) return;

    busy.current = true;
    setSaving(true);
    try {
      const data = { ticker: target.ticker, units: u, price: p, date };
      if (buying) await addLot({ data: { ...data, deductCash: fromCash } });
      else await sellUnits({ data });
      refresh();
      toast.success(
        `${buying ? "Bought" : "Sold"} ${fmtUnits(u)} ${target.name} for ${fmtGBP(total)}`,
      );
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
      <div className="mb-4 flex gap-1 rounded-full border border-hairline p-1">
        {(["buy", "sell"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-full py-1.5 text-sm font-medium transition-colors ${
              mode === m
                ? "bg-[var(--primary)] text-[var(--on-primary)]"
                : "text-text-muted hover:text-text-strong"
            }`}
            onClick={() => {
              setMode(m);
              setErrors({});
            }}
          >
            <span
              aria-hidden="true"
              className={`size-2 rounded-full border-[1.5px] border-current ${m === "buy" ? "bg-current" : ""}`}
            />
            {m === "buy" ? "Buy more" : "Sell"}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        <Field label={buying ? "Units to buy" : "Units to sell"} error={errors.units}>
          {(f) => (
            <div className="flex gap-2">
              <Input
                {...f}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder="0"
                value={units}
                onChange={(e) => {
                  setUnits(e.target.value);
                  setErrors((x) => ({ ...x, units: undefined }));
                }}
                className={inputCls}
              />
              {!buying && (
                <Button
                  type="button"
                  variant="ghost-line"
                  size="sm"
                  className="h-9 shrink-0"
                  onClick={() => setUnits(String(target.units))}
                >
                  All
                </Button>
              )}
            </div>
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
                onChange={(e) => {
                  setPrice(e.target.value);
                  setErrors((x) => ({ ...x, price: undefined }));
                }}
                className={inputCls}
              />
            )}
          </Field>
          <Field label="Date" error={errors.date}>
            {(f) => (
              <Input
                {...f}
                type="date"
                max={today()}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setErrors((x) => ({ ...x, date: undefined }));
                }}
                className={inputCls}
              />
            )}
          </Field>
        </div>
        {buying && control}
        {!buying && total > 0 && (
          <p className="text-[13px] text-text-body">
            <span className="num font-medium text-text-strong">{fmtGBP(total)}</span> goes into your
            cash balance.
            {u >= target.units && " This sells everything you own of it."}
          </p>
        )}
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
          {saving ? "Saving…" : buying ? "Record purchase" : "Record sale"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ─── Remove ──────────────────────────────────────────────────────────────────

export function RemoveHoldingDialog({
  target,
  onClose,
  onSell,
}: {
  target: TradeTarget | null;
  onClose: () => void;
  onSell: (target: TradeTarget) => void;
}) {
  const refresh = useRefreshPortfolio();
  const [saving, setSaving] = useState(false);

  async function handleDelete() {
    if (!target || saving) return;
    setSaving(true);
    try {
      await deleteHolding({ data: { ticker: target.ticker } });
      refresh();
      toast.success(`${target.name} removed`);
      onClose();
    } catch {
      toast.error("That didn't work. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="border-hairline bg-[var(--surface-card)] text-text-strong">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {target?.name}?</AlertDialogTitle>
          <AlertDialogDescription className="leading-relaxed text-text-muted">
            Use this for something added by mistake. All {target ? fmtUnits(target.units) : ""}{" "}
            units go, your cash stays the same, and it can&rsquo;t be undone. If you sold it, record
            a sale instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="sm:mt-0">Cancel</AlertDialogCancel>
          <Button
            variant="ghost-line"
            onClick={() => {
              if (target) onSell({ ...target, mode: "sell" });
              onClose();
            }}
          >
            Record a sale
          </Button>
          <Button variant="destructive" onClick={handleDelete} disabled={saving}>
            {saving ? "Removing…" : "Remove"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The buttons at the end of a holdings row. */
export function RowActions({
  holding,
  onTrade,
  onRemove,
}: {
  holding: Omit<TradeTarget, "mode">;
  onTrade: (target: TradeTarget) => void;
  onRemove: (target: TradeTarget) => void;
}) {
  const { ticker, name, units, lastPrice, currency, fxToGBP } = holding;
  const target: TradeTarget = { ticker, name, units, lastPrice, currency, fxToGBP, mode: "buy" };
  return (
    <div className="flex items-center justify-end gap-1">
      <button
        type="button"
        aria-label={`Buy or sell ${name}`}
        className="h-9 cursor-pointer whitespace-nowrap rounded-full px-3 text-[13px] font-medium text-text-strong transition-colors hover:bg-[var(--surface-elevated)]"
        onClick={() => onTrade(target)}
      >
        Buy / sell
      </button>
      <button
        type="button"
        aria-label={`Remove ${name}`}
        title="Remove"
        className="flex size-9 cursor-pointer items-center justify-center rounded-full text-text-muted transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--down)]"
        onClick={() => onRemove(target)}
      >
        <Trash2 className="size-4" />
      </button>
    </div>
  );
}
