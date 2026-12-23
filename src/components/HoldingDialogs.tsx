import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { getCashFlows, getPriceForDate, recordTrade, searchTicker } from "@/fns/holdings";
import { fmtGBP, fmtPrice, fmtUnits, localToday, priceUnit } from "@/lib/format";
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

const today = localToday;

/** While a list of matches is open, Escape closes the list and not the whole form. */
const keepOpenForList = (e: KeyboardEvent) => {
  if (document.querySelector("[data-matches]")) e.preventDefault();
};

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
      "holding-cost",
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

/** A stray click outside a form shouldn't throw away what was typed. Cancel and Escape still close it. */
const stay = (e: Event) => e.preventDefault();
const inputCls = "border-hairline bg-canvas text-text-strong";

/** Lets a buyer say whether the money came out of the cash tracked here. */
function useCashChoice(total: number) {
  const { data } = useQuery({ queryKey: ["cash-flows"], queryFn: () => getCashFlows() });
  const cash = data?.cashGBP ?? 0;
  const [choice, setChoice] = useState<boolean | null>(null);
  // Not until the cost is known: ticking it early could take more than there is.
  const fromCash = choice ?? (total > 0 && cash >= total);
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
      <DialogContent
        onPointerDownOutside={stay}
        onEscapeKeyDown={keepOpenForList}
        className="max-h-[calc(100dvh-1rem)] max-w-sm overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong"
      >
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
  const [where, setWhere] = useState("");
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
  const currency = known ? (auto.currency ?? undefined) : undefined;
  const price = ownPrice ?? (known ? auto.price.toFixed(2) : "");
  const total = parseFloat(units) * parseFloat(price) * (auto?.rate ?? 0);
  const { fromCash, control } = useCashChoice(total);
  const ratio = known && ownPrice !== null ? parseFloat(ownPrice) / auto.price : 1;
  const oddPrice = ratio > 20 || (ratio > 0 && ratio < 0.05);

  function pick(s: { ticker: string; name: string; exchange: string }) {
    setTicker(s.ticker);
    setLookup(s.ticker);
    setName(s.name);
    setWhere(s.exchange);
    setListOpen(false);
    setActive(-1);
    setErrors((e) => ({ ...e, ticker: undefined }));
  }

  function onTickerKey(e: React.KeyboardEvent) {
    if (!options.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const last = options.length - 1;
      const next =
        e.key === "ArrowDown" ? (active >= last ? 0 : active + 1) : active <= 0 ? last : active - 1;
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape") {
      setListOpen(false);
      setActive(-1);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const u = parseFloat(units);
    const p = parseFloat(price);
    const next: Errors = {};
    if (!ticker.trim()) next.ticker = "Choose a company or fund.";
    else if (!settled && ownPrice === null) next.price = "Still looking up the price. One moment.";
    else if (ownPrice === null && !known)
      next.ticker =
        "There's no price for this on that date. Pick it from the list, or type the price yourself.";
    if (!(u > 0)) next.units = "Enter how many you own.";
    if (!date) next.date = "Enter the date you bought it.";
    else if (date > today()) next.date = "This date is in the future.";
    if (ownPrice !== null && !(p > 0)) next.price = "Enter a price above zero.";
    setErrors(next);
    if (Object.keys(next).length) return;

    busy.current = true;
    setSaving(true);
    try {
      const { problem, note } = await recordTrade({
        data: {
          type: "buy",
          ticker: ticker.trim().toUpperCase(),
          units: u,
          date,
          ...(ownPrice !== null ? { price: p } : {}),
          useCashBalance: fromCash,
        },
      });
      if (problem) return setErrors({ form: problem });
      refresh();
      toast.success(`${name || ticker.trim().toUpperCase()} added`, {
        // The form already said where its own price came from.
        description: ownPrice !== null ? note : undefined,
      });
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
          <Field
            label="Company or fund"
            error={errors.ticker}
            hint={
              listOpen || !name
                ? undefined
                : `${name}${where && ` on ${where}`}${currency ? `, priced in ${priceUnit(currency)}` : ""}`
            }
          >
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
              data-matches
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
                  className={`flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm ${i === active ? "bg-[var(--surface-elevated)]" : ""}`}
                >
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full bg-[var(--primary)] ${i === active ? "" : "invisible"}`}
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-text-strong">{s.name}</span>
                    <span className="block truncate text-[13px] text-text-muted">
                      {s.ticker}
                      {s.exchange && `, ${s.exchange}`}
                    </span>
                  </span>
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
                      {currency === "GBp" ? "pence" : currency === "GBP" ? "pounds" : currency}.
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setOwnPrice(null)}
                    className="inline-flex items-center gap-1.5 text-text-strong underline underline-offset-4"
                  >
                    <RotateCcw className="size-3" />
                    Use the closing price, {fmtPrice(auto.price, currency)}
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
      <DialogContent
        onPointerDownOutside={stay}
        className="max-h-[calc(100dvh-1rem)] max-w-sm overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong"
      >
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
  const [ownPrice, setOwnPrice] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const u = parseFloat(units);
  const isToday = date === today();
  const { data: day, isFetching } = useQuery({
    queryKey: ["price-for-date", target.ticker, date],
    queryFn: () => getPriceForDate({ data: { ticker: target.ticker, date } }),
    enabled: !!date && date <= today(),
    staleTime: 60_000,
  });
  // Today's is the price on screen. Any other day's is what it closed at.
  const suggested = isToday ? target.lastPrice : (day?.price ?? 0);
  const price = ownPrice ?? (suggested > 0 ? suggested.toFixed(2) : "");
  const p = parseFloat(price);
  // The rate it will be saved at.
  const rate = day?.rate || (isToday ? (target.fxToGBP ?? 0) : 0);
  const total = u * p * rate;
  const buying = mode === "buy";
  const { fromCash, control } = useCashChoice(total);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    const next: Errors = {};
    if (!(u > 0)) next.units = "Enter a number above zero.";
    else if (!buying && u > target.units) next.units = `You own ${fmtUnits(target.units)}.`;
    if (!(p > 0))
      next.price = isFetching
        ? "Still looking up the price. One moment."
        : "Enter a price above zero.";
    if (!date) next.date = "Enter a date.";
    else if (date > today()) next.date = "This date is in the future.";
    setErrors(next);
    if (Object.keys(next).length) return;

    busy.current = true;
    setSaving(true);
    try {
      const { problem, amountGBP, note } = await recordTrade({
        data: {
          type: mode,
          ticker: target.ticker,
          units: u,
          price: p,
          date,
          useCashBalance: buying ? fromCash : true,
        },
      });
      if (problem) return setErrors({ form: problem });
      refresh();
      toast.success(
        `${buying ? "Bought" : "Sold"} ${fmtUnits(u)} ${target.name} for ${fmtGBP(amountGBP ?? total)}`,
        { description: note },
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
          <Field
            label={`Price per unit (${priceUnit(target.currency)})`}
            error={errors.price}
            hint={
              ownPrice !== null && suggested > 0 ? (
                <button
                  type="button"
                  onClick={() => setOwnPrice(null)}
                  className="text-left text-text-strong underline underline-offset-4"
                >
                  Use {fmtPrice(suggested, target.currency)}
                </button>
              ) : isToday ? undefined : isFetching ? (
                "Looking up the price…"
              ) : suggested > 0 ? (
                "Closing price that day"
              ) : (
                "No price for that day. Type yours."
              )
            }
          >
            {(f) => (
              <Input
                {...f}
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
