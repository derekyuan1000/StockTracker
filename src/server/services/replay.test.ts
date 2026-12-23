import { describe, expect, test } from "bun:test";
import { explain, replay, type ReplayTrade } from "./replay";

const t = (id: number, type: string, units: number, price: number, date: string): ReplayTrade => ({
  id,
  type,
  units,
  price,
  amountGBP: units * price,
  date,
});
const cost = (x: ReplayTrade) => x.amountGBP / x.units;

describe("replay", () => {
  test("sells the oldest first", () => {
    const r = replay(
      [
        t(1, "buy", 10, 1, "2026-01-01"),
        t(2, "buy", 10, 2, "2026-02-01"),
        t(3, "sell", 15, 3, "2026-03-01"),
      ],
      cost,
    );
    expect(r.lots).toEqual([{ tradeId: 2, units: 5, buyPrice: 2, dateBought: "2026-02-01" }]);
    expect(r.realised).toBe(45 - 10 - 10);
  });

  test("notices sales of too much, or before the purchase", () => {
    const early = replay(
      [t(1, "buy", 10, 1, "2026-02-01"), t(2, "sell", 5, 1, "2026-01-01")],
      cost,
    );
    expect([...early.early]).toEqual([2]);
    expect(early.short.size).toBe(0);
    const short = replay(
      [t(1, "buy", 10, 1, "2026-01-01"), t(2, "sell", 11, 1, "2026-02-01")],
      cost,
    );
    expect([...short.short]).toEqual([2]);
  });
});

describe("explain", () => {
  // The January purchase was added after the sale, so the sale came out of February's.
  const trades = [
    t(1, "buy", 10, 2, "2026-02-01"),
    t(2, "sell", 10, 3, "2026-03-01"),
    t(3, "buy", 10, 1, "2026-01-01"),
  ];
  test("follows the order they were recorded in", () => {
    expect(explain(trades, [{ units: 10, buyPrice: 1, dateBought: "2026-01-01" }])).not.toBeNull();
  });
  test("falls back to date order", () => {
    expect(explain(trades, [{ units: 10, buyPrice: 2, dateBought: "2026-02-01" }])).not.toBeNull();
  });
  test("is null when they don't add up", () => {
    expect(explain(trades, [{ units: 9, buyPrice: 2, dateBought: "2026-02-01" }])).toBeNull();
    expect(explain(trades, [])).toBeNull();
  });
});
