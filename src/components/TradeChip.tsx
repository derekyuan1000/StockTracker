const LABELS: Record<string, string> = {
  buy: "Buy",
  sell: "Sell",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  fee: "Fee",
};

// A filled dot is something added, a hollow one is something taken out.
const FILLED = new Set(["buy", "deposit"]);

/** The kind of a transaction, marked with a dot. */
export function TradeChip({ type }: { type: string }) {
  const kind = type.toLowerCase();
  return (
    <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium text-text-strong">
      <span
        aria-hidden="true"
        className={`size-2.5 shrink-0 rounded-full border-2 border-current ${FILLED.has(kind) ? "bg-current" : ""}`}
      />
      {LABELS[kind] ?? type}
    </span>
  );
}
