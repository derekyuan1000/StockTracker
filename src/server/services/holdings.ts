import { and, asc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { holdings, lots, trades } from "@/server/db/schema";
import { fetchFundamentals, fetchHistory, fetchQuote } from "@/server/market/yahoo";
import { getFxRate } from "@/server/market/fx";
import { adjustCash } from "./portfolio";

// ─── addHolding ───────────────────────────────────────────────────────────────

export async function addHolding(
  userId: string,
  data: {
    ticker: string;
    units: number;
    dateBought: string;
    price?: number;
    bucket: "Fund" | "Stock";
    allocTarget: number;
    deductCash: boolean;
  },
) {
  const { ticker, units, dateBought, price, bucket, allocTarget, deductCash } = data;

  const [existing] = await db
    .select()
    .from(holdings)
    .where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker)))
    .limit(1);

  let currency: string = existing?.currency ?? "GBp";
  let name = existing?.name ?? ticker;

  if (!existing) {
    name = ticker;
    let sector = "";
    try {
      const q = await fetchQuote(ticker);
      name = q.name;
      currency = q.currency;
    } catch {}
    try {
      const f = await fetchFundamentals(ticker);
      sector = f.sector ?? "";
    } catch {}
    await db.insert(holdings).values({
      userId,
      ticker,
      name,
      bucket,
      sector,
      currency,
      allocTarget,
      thesis: "",
      bearCase: "",
    });
  }

  // Auto-detect buy price from history if not provided
  let buyPrice = price;
  if (!buyPrice) {
    try {
      const history = await fetchHistory(ticker, "1Y");
      const target = new Date(dateBought).getTime();
      const bar = history.reduce((best, b) =>
        Math.abs(b.ts - target) < Math.abs(best.ts - target) ? b : best,
      );
      buyPrice = bar.close || (await fetchQuote(ticker)).lastPrice;
    } catch {
      buyPrice = 0;
    }
  }

  await db.insert(lots).values({ userId, ticker, units, buyPrice, dateBought });

  if (buyPrice) {
    const amountGBP = buyPrice * units * (await getFxRate(currency));
    if (deductCash) await adjustCash(userId, -amountGBP);
    await db.insert(trades).values({
      userId,
      type: "buy",
      ticker,
      name,
      units,
      price: buyPrice,
      amountGBP,
      date: dateBought,
    });
  }
}

// ─── deleteHolding ───────────────────────────────────────────────────────────

export async function deleteHolding(userId: string, ticker: string) {
  // lots cascade-delete via FK onDelete:'cascade'
  await db.delete(holdings).where(and(eq(holdings.userId, userId), eq(holdings.ticker, ticker)));
}

// ─── sellUnits ────────────────────────────────────────────────────────────────

export async function sellUnits(
  userId: string,
  data: { ticker: string; units: number; price: number; date?: string },
) {
  const [holding] = await db
    .select()
    .from(holdings)
    .where(and(eq(holdings.userId, userId), eq(holdings.ticker, data.ticker)))
    .limit(1);
  const currency = holding?.currency ?? "GBp";

  const tickerLots = await db
    .select()
    .from(lots)
    .where(and(eq(lots.userId, userId), eq(lots.ticker, data.ticker)))
    .orderBy(asc(lots.dateBought));

  const totalUnits = tickerLots.reduce((s, l) => s + l.units, 0);

  // What the units being sold cost, oldest first, for the realised gain.
  let toCost = data.units;
  let soldCost = 0;
  for (const lot of tickerLots) {
    const used = Math.min(toCost, lot.units);
    soldCost += used * lot.buyPrice;
    toCost -= used;
  }

  if (data.units >= totalUnits) {
    // Selling entire position — cascade-deletes lots via FK
    await db
      .delete(holdings)
      .where(and(eq(holdings.userId, userId), eq(holdings.ticker, data.ticker)));
  } else {
    // Partial sell: FIFO reduction
    let remaining = data.units;
    for (const lot of tickerLots) {
      if (remaining <= 0) break;
      if (lot.units <= remaining) {
        await db.delete(lots).where(eq(lots.id, lot.id));
        remaining -= lot.units;
      } else {
        await db
          .update(lots)
          .set({ units: lot.units - remaining })
          .where(eq(lots.id, lot.id));
        remaining = 0;
      }
    }
  }

  // Credit proceeds to available cash
  const rate = await getFxRate(currency);
  const proceedsGBP = data.price * data.units * rate;
  await adjustCash(userId, proceedsGBP, proceedsGBP - soldCost * rate);

  // Log the sell so it appears in Transactions and Community feed
  const sellDate = data.date ?? new Date().toISOString().split("T")[0];
  await db.insert(trades).values({
    userId,
    type: "sell",
    ticker: data.ticker,
    name: holding?.name ?? data.ticker,
    units: data.units,
    price: data.price,
    amountGBP: proceedsGBP,
    date: sellDate,
  });

  return { closed: data.units >= totalUnits };
}

// ─── addLot ───────────────────────────────────────────────────────────────────

export async function addLot(
  userId: string,
  data: { ticker: string; units: number; price: number; date: string; deductCash?: boolean },
) {
  await db.insert(lots).values({
    userId,
    ticker: data.ticker,
    units: data.units,
    buyPrice: data.price,
    dateBought: data.date,
  });

  // Deduct cost from available cash
  const [holding] = await db
    .select()
    .from(holdings)
    .where(and(eq(holdings.userId, userId), eq(holdings.ticker, data.ticker)))
    .limit(1);
  const currency = holding?.currency ?? "GBp";
  const costGBP = data.price * data.units * (await getFxRate(currency));
  if (data.deductCash !== false) await adjustCash(userId, -costGBP);

  // Log the buy so it shows in Transactions, the same way a sale does
  await db.insert(trades).values({
    userId,
    type: "buy",
    ticker: data.ticker,
    name: holding?.name ?? data.ticker,
    units: data.units,
    price: data.price,
    amountGBP: costGBP,
    date: data.date,
  });
}

// ─── updateLot ───────────────────────────────────────────────────────────────

export async function updateLot(
  userId: string,
  data: { id: number; units: number; price: number; date: string },
) {
  await db
    .update(lots)
    .set({ units: data.units, buyPrice: data.price, dateBought: data.date })
    .where(and(eq(lots.id, data.id), eq(lots.userId, userId)));
}

// ─── deleteLot ───────────────────────────────────────────────────────────────

export async function deleteLot(userId: string, id: number) {
  const [lot] = await db
    .select()
    .from(lots)
    .where(and(eq(lots.id, id), eq(lots.userId, userId)))
    .limit(1);
  if (!lot) return;
  await db.delete(lots).where(and(eq(lots.id, id), eq(lots.userId, userId)));
  const [remaining] = await db
    .select()
    .from(lots)
    .where(and(eq(lots.userId, userId), eq(lots.ticker, lot.ticker)))
    .limit(1);
  if (!remaining) {
    await db
      .delete(holdings)
      .where(and(eq(holdings.userId, userId), eq(holdings.ticker, lot.ticker)));
  }
}
