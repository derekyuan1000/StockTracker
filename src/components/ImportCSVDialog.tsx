import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useRefreshPortfolio } from "@/components/HoldingDialogs";
import { TradeChip } from "@/components/TradeChip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableNumericCell,
  TableRow,
} from "@/components/ui/table";
import { importRows } from "@/fns/holdings";
import { fmtDate, fmtGBP, fmtGBPSigned, fmtUnits } from "@/lib/format";
import { parsePortfolioCSV } from "@/lib/portfolio-csv";

const COLUMNS = [
  ["Symbol", "VOD.L, AAPL"],
  ["Transaction Type", "BUY or SELL"],
  ["Trade Date", "20261223 or 2026-12-23"],
  ["Purchase Price", "pence for most London shares, dollars for US ones"],
  ["Quantity", "number of units"],
];

/** Choose a file, look at what's in it, then save it all in one go. */
export function ImportCSVDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = () => {
    // Leaving half way would hide whether it worked.
    if (saving) return;
    setText(null);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        className={`max-h-[calc(100dvh-1rem)] overflow-y-auto border-hairline bg-[var(--surface-card)] text-text-strong ${text === null ? "max-w-md" : "max-w-2xl"}`}
      >
        <DialogHeader>
          <DialogTitle>Import from CSV</DialogTitle>
          <DialogDescription>
            {text === null
              ? "You'll see every row before anything is saved."
              : "Check these are right. Nothing is saved yet."}
          </DialogDescription>
        </DialogHeader>
        {text === null ? (
          <>
            <div className="space-y-3 text-sm leading-relaxed text-text-body">
              <p>
                This reads the file you get from Export on this page, or in a Yahoo Finance
                portfolio. Other files work if the first row has these column names:
              </p>
              <ul className="space-y-1.5 text-text-muted">
                {COLUMNS.map(([name, example]) => (
                  <li key={name}>
                    <span className="font-medium text-text-strong">{name}</span>: {example}
                  </li>
                ))}
              </ul>
            </div>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) setText(await file.text());
              }}
            />
            <DialogFooter className="mt-2 gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button onClick={() => input.current?.click()}>Choose file</Button>
            </DialogFooter>
          </>
        ) : (
          <Preview
            text={text}
            saving={saving}
            setSaving={setSaving}
            onBack={() => setText(null)}
            onDone={() => {
              setText(null);
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Preview({
  text,
  saving,
  setSaving,
  onBack,
  onDone,
}: {
  text: string;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const refresh = useRefreshPortfolio();
  const { rows, skipped, problem } = useMemo(() => parsePortfolioCSV(text), [text]);
  const [includeRepeats, setIncludeRepeats] = useState(false);
  // A file that has deposits in it is a full record, so its purchases came out of them.
  const [useCashBalance, setUseCashBalance] = useState(() =>
    rows.some((r) => r.type === "deposit"),
  );
  const [error, setError] = useState("");
  const options = { includeRepeats, useCashBalance };
  const {
    data: check,
    isFetching,
    isError,
  } = useQuery({
    queryKey: ["import-check", rows, options],
    queryFn: () => importRows({ data: { rows, save: false, ...options } }),
    enabled: rows.length > 0,
    staleTime: 0,
    gcTime: 0,
    placeholderData: (old) => old,
  });

  const byLine = new Map(check?.checks.map((c) => [c.line, c]));
  const repeats = check?.checks.filter((c) => c.repeat).length ?? 0;
  const problems = [
    ...skipped,
    ...rows.flatMap((r) => {
      const why = byLine.get(r.line)?.problem;
      return why ? [{ line: r.line, what: `${r.type} ${r.ticker}`, why }] : [];
    }),
  ].sort((a, b) => a.line - b.line);
  const added = check?.added ?? 0;
  const failed = problem ?? check?.problem ?? (isError ? "We couldn't check this file." : "");

  async function handleImport() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const result = await importRows({ data: { rows, save: true, ...options } });
      if (result.problem) return setError(result.problem);
      refresh();
      toast.success(`${result.added} ${result.added === 1 ? "row" : "rows"} imported`);
      onDone();
    } catch {
      setError("That didn't work. Nothing was saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="min-w-0 space-y-4">
        {failed ? (
          <p role="alert" className="text-sm text-[var(--down)]">
            {failed}
          </p>
        ) : rows.length === 0 && problems.length === 0 ? (
          <p className="text-sm text-text-muted">There are no rows in this file.</p>
        ) : null}

        {problems.length > 0 && (
          <div className="rounded-sm border border-hairline p-4 text-[13px]">
            <p className="font-medium text-text-strong">
              {problems.length} {problems.length === 1 ? "row" : "rows"} will be left out
            </p>
            <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto text-text-muted">
              {problems.map((p) => (
                <li key={p.line}>
                  <span className="text-text-body">
                    Row {p.line}, {p.what}:
                  </span>{" "}
                  {p.why}
                </li>
              ))}
            </ul>
          </div>
        )}

        {rows.length > 0 && (
          <div className="max-h-72 overflow-auto rounded-sm border border-hairline">
            <Table>
              <TableHeader className="sticky top-0">
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Ticker</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const c = byLine.get(r.line);
                  const out = !!c?.problem || (!!c?.repeat && !includeRepeats);
                  return (
                    <TableRow key={r.line} className={out ? "opacity-50" : ""}>
                      <TableCell className="whitespace-nowrap text-text-muted">
                        {fmtDate(r.date)}
                      </TableCell>
                      <TableCell>
                        <TradeChip type={r.type} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-text-strong">
                        {r.ticker || r.note || "Cash"}
                        {c?.repeat && (
                          <span className="ml-2 text-[13px] text-text-muted">already here</span>
                        )}
                      </TableCell>
                      <TableNumericCell>
                        {r.ticker ? fmtUnits(r.units) : fmtGBP(r.amountGBP)}
                      </TableNumericCell>
                      <TableNumericCell className="text-text-muted">
                        {r.price?.toLocaleString("en-GB", { maximumFractionDigits: 4 }) ?? "—"}
                      </TableNumericCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {rows.some((r) => r.ticker) && (
          <Tick checked={useCashBalance} onChange={setUseCashBalance}>
            Purchases and sales change my cash balance
            {check && !failed && (
              <span className="block text-text-muted">
                {Math.abs(check.cashChangeGBP) < 0.005
                  ? "It stays the same."
                  : `It changes by ${fmtGBPSigned(check.cashChangeGBP)}.`}
              </span>
            )}
          </Tick>
        )}
        {repeats > 0 && (
          <Tick checked={includeRepeats} onChange={setIncludeRepeats}>
            Add the {repeats} {repeats === 1 ? "row" : "rows"} already here again
          </Tick>
        )}
        {error && (
          <p role="alert" className="text-[13px] text-[var(--down)]">
            {error}
          </p>
        )}
      </div>
      <DialogFooter className="mt-2 gap-2">
        <Button variant="ghost" onClick={onBack} disabled={saving}>
          Choose another file
        </Button>
        <Button onClick={handleImport} disabled={saving || isFetching || !added || !!failed}>
          {saving
            ? "Importing…"
            : isFetching
              ? "Checking…"
              : `Import ${added} ${added === 1 ? "row" : "rows"}`}
        </Button>
      </DialogFooter>
    </>
  );
}

function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-text-body">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 accent-[var(--primary)]"
      />
      <span>{children}</span>
    </label>
  );
}
