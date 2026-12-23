import { dir } from "@stocktracker/shared";

export {
  fmtGBP,
  fmtGBPSigned,
  fmtPct,
  fmtNum,
  fmtCompact,
  fmtWordNum,
  fmtMarketTime,
  dir,
} from "@stocktracker/shared";

// Web-only: Tailwind class name keyed off the platform-agnostic `dir()` token.
export const dirClass = (v: number) =>
  ({
    up: "text-[var(--up)]",
    down: "text-[var(--down)]",
    flat: "text-text-muted-strong",
  })[dir(v)];

// ─── Prices in their own currency ────────────────────────────────────────────

const SYMBOL: Record<string, string> = { GBP: "£", USD: "$", EUR: "€", JPY: "¥" };

/** What to call a price in a form label: "pence", "£", "$"… */
export const priceUnit = (currency = "GBp") =>
  currency === "GBp" ? "pence" : (SYMBOL[currency] ?? currency);

/** A share price with its own unit: 464.30p, $458.91, £12.40. */
export function fmtPrice(value: number, currency = "GBp", digits = 2) {
  const n = new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  if (currency === "GBp") return `${n}p`;
  if (!currency) return n;
  const symbol = SYMBOL[currency];
  return symbol ? `${symbol}${n}` : `${n} ${currency}`;
}

/**
 * Saved trades don't record a currency, so work it out: Yahoo gives US listings
 * no suffix, and London ones are in pence unless the amount says pounds.
 */
export function tradeCurrency(t: {
  ticker: string;
  units: number;
  price: number;
  amountGBP: number;
}) {
  const [, suffix] = t.ticker.split(".");
  if (!suffix) return "USD";
  if (suffix !== "L") return "";
  const inPounds = Math.abs(t.units * t.price - t.amountGBP) < 0.01 * Math.abs(t.amountGBP);
  return inPounds ? "GBP" : "GBp";
}

/** Today where the person is, as 2026-12-18. */
export function localToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** 2026-12-18 as 18 Dec 2026. */
export function fmtDate(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** 1,311 days as "3y 7m", 84 as "2m", 9 as "9d". */
export function fmtHeld(days: number) {
  if (days < 31) return `${days}d`;
  const months = Math.floor(days / 30.44);
  if (months < 12) return `${months}m`;
  return months % 12 ? `${Math.floor(months / 12)}y ${months % 12}m` : `${months / 12}y`;
}

/** 30, 1,050 or 12.375: no trailing zeros. */
export const fmtUnits = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 4 });

/** For chart axes: £450, £1.2k, £250k, £1.5m. */
export const fmtAxisGBP = (v: number) =>
  `${v < 0 ? "−" : ""}£${new Intl.NumberFormat("en-GB", {
    notation: "compact",
    maximumFractionDigits: Math.abs(v) < 1000 ? 0 : 1,
  })
    .format(Math.abs(v))
    .toLowerCase()}`;
