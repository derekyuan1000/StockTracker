import { expect, test } from "bun:test";
import { londonIsOpen } from "./market-hours";
import { parsePortfolioCSV } from "./portfolio-csv";

const open = (iso: string) => londonIsOpen(new Date(iso));

test("London hours, summer time and holidays", () => {
  expect(open("2026-12-22T07:59:00Z")).toBe(false);
  expect(open("2026-12-22T08:00:00Z")).toBe(true);
  expect(open("2026-12-22T16:29:00Z")).toBe(true);
  expect(open("2026-12-22T16:30:00Z")).toBe(false);
  expect(open("2026-07-01T07:00:00Z")).toBe(true); // 08:00 in London
  expect(open("2026-12-24T13:00:00Z")).toBe(false); // closes at 12:30
  expect(open("2026-12-25T11:00:00Z")).toBe(false);
  expect(open("2026-12-28T11:00:00Z")).toBe(false); // Boxing Day was a Saturday
  expect(open("2026-04-03T11:00:00Z")).toBe(false); // Good Friday
  expect(open("2026-04-06T11:00:00Z")).toBe(false); // Easter Monday
  expect(open("2026-12-26T11:00:00Z")).toBe(false);
});

test("reads thousands, three kinds of date, and says why it skips a row", () => {
  const { rows, skipped } = parsePortfolioCSV(
    [
      "Symbol,Transaction Type,Trade Date,Purchase Price,Quantity",
      'tsco.l,buy,20260202,460,"1,200"',
      "AAPL,SELL,2026-02-03,200.5,1",
      "VOD.L,BUY,04/02/2026,80,5",
      "VOD.L,SELL,20260205,,5",
      "$$CASH_TX,FEE,20260206,,9.99",
      "VOD.L,BUY,20260231,80,5",
    ].join("\n"),
  );
  expect(rows.map((r) => [r.type, r.ticker, r.units, r.date])).toEqual([
    ["buy", "TSCO.L", 1200, "2026-02-02"],
    ["sell", "AAPL", 1, "2026-02-03"],
    ["buy", "VOD.L", 5, "2026-02-04"],
    ["withdrawal", "", 0, "2026-02-06"],
  ]);
  expect(skipped.map((s) => s.line)).toEqual([5, 7]);
});
