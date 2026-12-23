import { expect, test } from "bun:test";
import { compute, type Holding } from "./portfolio";

const base = {
  bucket: "Stock",
  sector: "",
  currency: "GBp",
  units: 10,
  avgBuyP: 100,
  spark: [],
  targetP: 0,
};
const make = (over: Partial<Holding>) =>
  ({ ...base, name: "X", ticker: "X", ...over }) as unknown as Holding;

test("a holding without a price is left out, not counted as a loss", () => {
  const p = compute(
    [make({ lastPrice: 150, prevClose: 140 }), make({ ticker: "Y", lastPrice: 0, prevClose: 0 })],
    50,
  );
  expect(p.marketValue).toBeCloseTo(15, 6);
  expect(p.cost).toBeCloseTo(10, 6);
  expect(p.unrealisedPct).toBeCloseTo(50, 6);
  expect(p.totalValue).toBeCloseTo(65, 6);
  expect(p.unpriced.map((r) => r.ticker)).toEqual(["Y"]);
});

test("an unknown exchange rate counts as no price", () => {
  const p = compute([make({ currency: "USD", fxToGBP: 0, lastPrice: 100, prevClose: 100 })], 0);
  expect(p.unpriced.length).toBe(1);
});

test("day change ignores cash and starts from the price paid for units bought today", () => {
  const p = compute([make({ lastPrice: 110, prevClose: 100, prevValueGBP: 11 })], -5000);
  expect(p.dayChangeGBP).toBeCloseTo(0, 6);
});
