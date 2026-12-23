import Papa from "papaparse";
import type { ImportRow } from "@/server/mcp/edits";

export type SkippedRow = { line: number; what: string; why: string };

/** Column names we understand, from Yahoo Finance and from this site's own export. */
const COLUMNS = {
  ticker: ["symbol", "ticker"],
  type: ["transaction type", "type"],
  date: ["trade date", "date"],
  price: ["purchase price", "buy price", "price"],
  units: ["quantity", "units", "shares"],
  currency: ["currency"],
  amount: ["amount", "amount (£)"],
  note: ["note", "comment"],
};

/** 1,234.50 or £1,234.50 as a number. */
function toNumber(raw: string): number {
  const cleaned = raw.replace(/[£$€\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, "");
  return /^-?\d*\.?\d+(e-?\d+)?$/i.test(cleaned) ? Number(cleaned) : NaN;
}

/** 20261223, 2026-12-23 or 23/12/2026 as 2026-12-23. */
function toDay(raw: string): string | null {
  const m =
    raw.match(/^(\d{4})(\d{2})(\d{2})$/) ??
    raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) ??
    raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  const day = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) ? day : null;
}

const CASH_TYPES: Record<string, "deposit" | "withdrawal"> = {
  deposit: "deposit",
  withdrawal: "withdrawal",
  withdraw: "withdrawal",
  fee: "withdrawal",
};

export function parsePortfolioCSV(text: string): {
  rows: ImportRow[];
  skipped: SkippedRow[];
  problem?: string;
} {
  const { data } = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: false });
  const headers = (data[0] ?? []).map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(
    Object.entries(COLUMNS).map(([key, names]) => [
      key,
      names.map((n) => headers.indexOf(n)).find((i) => i >= 0) ?? -1,
    ]),
  ) as Record<keyof typeof COLUMNS, number>;
  if (at.ticker < 0 || at.date < 0 || at.units < 0)
    return {
      rows: [],
      skipped: [],
      problem: "The first row needs columns called Symbol, Trade Date and Quantity.",
    };

  const rows: ImportRow[] = [];
  const skipped: SkippedRow[] = [];
  data.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (key: keyof typeof COLUMNS) => (cells[at[key]] ?? "").trim();
    if (cells.every((c) => !c.trim())) return;

    const symbol = get("ticker").toUpperCase();
    // Files this site exported before 2027 have no type column, and every row is a purchase.
    const type = (at.type < 0 ? "buy" : get("type")).toLowerCase();
    const skip = (why: string) =>
      skipped.push({ line, what: [type, symbol].filter(Boolean).join(" ") || "Row", why });

    const date = toDay(get("date"));
    const units = toNumber(get("units"));
    const cash = symbol === "$$CASH_TX" || symbol === "";
    const amount = get("amount") ? toNumber(get("amount")) : units;
    if (!date) return skip(get("date") ? `"${get("date")}" isn't a date we can read` : "No date");

    if (cash) {
      const kind = CASH_TYPES[type];
      if (!kind) return skip(symbol ? `We don't know the type "${type}"` : "No symbol");
      if (!(amount > 0)) return skip("No amount");
      rows.push({
        line,
        type: kind,
        ticker: "",
        units: 0,
        price: null,
        currency: null,
        amountGBP: amount,
        date,
        note: (get("note") || (type === "fee" ? "Fee" : "")).slice(0, 200),
      });
      return;
    }
    if (type !== "buy" && type !== "sell")
      return skip(type ? `We don't know the type "${type}"` : "It doesn't say buy or sell");
    if (!(units > 0)) return skip("No quantity");
    const price = toNumber(get("price"));
    if (!(price > 0)) return skip("No price");
    rows.push({
      line,
      type,
      ticker: symbol,
      units,
      price,
      currency: get("currency") || null,
      amountGBP: 0,
      date,
      note: "",
    });
  });
  return { rows, skipped };
}

type ExportTrade = {
  type: string;
  ticker: string;
  name: string;
  units: number;
  price: number;
  amountGBP: number;
  currency: string | null;
  date: string;
};
type ExportFlow = { type: string; amountGBP: number; date: string; note: string };

/** Everything bought, sold, paid in and taken out, oldest first. The importer reads it back. */
export function historyCSV(trades: ExportTrade[], flows: ExportFlow[]): string {
  const say = (type: string) => type[0].toUpperCase() + type.slice(1);
  // Both lists arrive newest first. Turned round, trades made on one day stay in order.
  const rows = [
    ...[...flows]
      .reverse()
      .map((f) => [f.date, say(f.type), "", "", "", "", "", f.amountGBP.toFixed(2), f.note]),
    ...[...trades]
      .reverse()
      .map((t) => [
        t.date,
        say(t.type),
        t.ticker,
        t.name,
        t.units,
        t.price,
        t.currency ?? "",
        t.amountGBP.toFixed(2),
        "",
      ]),
  ].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const fields = ["Date", "Type", "Ticker", "Company", "Units", "Price", "Currency", "Amount (£)"];
  return "\uFEFF" + Papa.unparse({ fields: [...fields, "Note"], data: rows });
}
