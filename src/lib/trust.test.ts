import { describe, expect, test } from "bun:test";
import { londonFirst } from "./listings";
import { historyCSV, parsePortfolioCSV } from "./portfolio-csv";

describe("londonFirst", () => {
  const order = (l: [string, string][]) =>
    londonFirst(l.map(([ticker, name]) => ({ ticker, name }))).map((x) => x.ticker);
  test("moves a London listing to where the same company was first", () => {
    expect(
      order([
        ["X", "Other"],
        ["LYG", "Lloyds Banking Group plc"],
        ["Y", "Another"],
        ["LLOY.L", "Lloyds Banking Group PLC"],
      ]),
    ).toEqual(["X", "LLOY.L", "LYG", "Y"]);
  });
  test("leaves other companies and foreign shares traded in London alone", () => {
    expect(
      order([
        ["MSFT", "Microsoft"],
        ["0QYP.L", "Microsoft"],
        ["ABC.L", "ABC"],
      ]),
    ).toEqual(["MSFT", "0QYP.L", "ABC.L"]);
  });
});

test("an export reads back as the same trades and cash, in order", () => {
  const t = (type: string, ticker: string, units: number, price: number, date: string) => ({
    type,
    ticker,
    name: 'A "B", C',
    units,
    price,
    amountGBP: 1.234,
    currency: "GBp",
    date,
  });
  const csv = historyCSV(
    [t("sell", "A.L", 0.35, 12.3456789, "2026-03-01"), t("buy", "A.L", 1, 10, "2026-03-01")],
    [
      { type: "withdrawal", amountGBP: 5, date: "2026-04-01", note: "" },
      { type: "deposit", amountGBP: 100.5, date: "2026-01-01", note: "Start, first" },
    ],
  );
  const { rows, skipped } = parsePortfolioCSV(csv);
  expect(skipped).toEqual([]);
  expect(
    rows.map((r) => [r.type, r.ticker, r.units, r.price, r.currency, r.amountGBP, r.date, r.note]),
  ).toEqual([
    ["deposit", "", 0, null, null, 100.5, "2026-01-01", "Start, first"],
    ["buy", "A.L", 1, 10, "GBp", 0, "2026-03-01", ""],
    ["sell", "A.L", 0.35, 12.3456789, "GBp", 0, "2026-03-01", ""],
    ["withdrawal", "", 0, null, null, 5, "2026-04-01", ""],
  ]);
});
