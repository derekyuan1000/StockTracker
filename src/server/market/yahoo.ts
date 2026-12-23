import { londonFirst } from "@/lib/listings";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../db/client";
import { quoteCache } from "../db/schema";
import type {
  CacheKind,
  EarningsData,
  Fundamentals,
  HistoryRange,
  NewsItem,
  OHLCBar,
  Quote,
  SearchResult,
} from "./types";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

// ─── Requests ─────────────────────────────────────────────────────────────────

const TIMEOUT_MS = 6000;
const AT_ONCE = 10;
let running = 0;
const waiting: (() => void)[] = [];

/** Every Yahoo call goes through here: a few at a time, and never waiting for long. */
async function yahoo(url: string, headers: Record<string, string> = {}): Promise<Response> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Read it all here, so the time limit covers the body too.
    const body = await res.arrayBuffer();
    return new Response(res.status === 204 ? null : body, {
      status: res.status,
      headers: res.headers,
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

// ─── Yahoo session (cookie + crumb) ──────────────────────────────────────────
// Yahoo's /v7/finance/quote endpoint (name + fundamentals) now requires a crumb
// token paired with the session cookie it was minted against. /v8/chart does not.
// We obtain a cookie, exchange it for a crumb, and memoize the pair until it 401s.

let sessionPromise: Promise<{ cookie: string; crumb: string }> | null = null;

async function fetchCookie(): Promise<string> {
  for (const url of ["https://fc.yahoo.com/", "https://finance.yahoo.com/"]) {
    try {
      const res = await yahoo(url);
      const setCookies = res.headers.getSetCookie?.() ?? [];
      const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
      if (cookie) return cookie;
    } catch {
      // try next host
    }
  }
  return "";
}

function getSession(): Promise<{ cookie: string; crumb: string }> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const cookie = await fetchCookie();
    const res = await yahoo(
      "https://query2.finance.yahoo.com/v1/test/getcrumb",
      cookie ? { Cookie: cookie } : {},
    );
    const crumb = (await res.text()).trim();
    if (!crumb || crumb.includes("<")) throw new Error("Failed to obtain Yahoo crumb");
    return { cookie, crumb };
  })().catch((err) => {
    sessionPromise = null; // allow a fresh attempt on the next call
    throw err;
  });
  return sessionPromise;
}

// ─── Cache helper ────────────────────────────────────────────────────────────

const inFlight = new Map<string, Promise<unknown>>();

/** Shares one lookup between everyone asking for the same thing at the same moment. */
function cached<T>(
  cacheKey: string,
  kind: CacheKind,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const key = `${kind}|${cacheKey}`;
  const already = inFlight.get(key) as Promise<T> | undefined;
  if (already) return already;
  const work = lookUp(cacheKey, kind, ttlSeconds, fetcher).finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}

async function lookUp<T>(
  cacheKey: string, // ticker or ticker:range for history
  kind: CacheKind,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  const since = new Date(Date.now() - ttlSeconds * 1000);
  const [hit] = await db
    .select()
    .from(quoteCache)
    .where(
      and(
        eq(quoteCache.ticker, cacheKey),
        eq(quoteCache.kind, kind),
        gt(quoteCache.fetchedAt, since),
      ),
    )
    .limit(1);

  if (hit) return hit.payload as T;

  try {
    const data = await fetcher();
    await db
      .insert(quoteCache)
      .values({
        ticker: cacheKey,
        kind,
        payload: data as Record<string, unknown>,
        fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [quoteCache.ticker, quoteCache.kind],
        set: { payload: data as Record<string, unknown>, fetchedAt: new Date() },
      });
    return data;
  } catch (err) {
    // Serve stale cache if Yahoo is rate-limited or down
    const [stale] = await db
      .select()
      .from(quoteCache)
      .where(and(eq(quoteCache.ticker, cacheKey), eq(quoteCache.kind, kind)))
      .limit(1);
    if (stale) return stale.payload as T;
    throw err;
  }
}

// ─── Raw fetchers ─────────────────────────────────────────────────────────────

// /v7/finance/quote — name + fundamentals in one call. Requires cookie + crumb.
async function rawV7Quote(ticker: string, retried = false): Promise<Record<string, unknown>> {
  const { cookie, crumb } = await getSession();
  const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(
    ticker,
  )}&crumb=${encodeURIComponent(crumb)}`;
  const res = await yahoo(url, cookie ? { Cookie: cookie } : {});
  // A stale/invalid crumb returns 401/403 — refresh the session once and retry.
  if ((res.status === 401 || res.status === 403) && !retried) {
    sessionPromise = null;
    return rawV7Quote(ticker, true);
  }
  if (!res.ok) throw new Error(`v7/quote ${res.status} for ${ticker}`);
  const json = await res.json();
  const result = json?.quoteResponse?.result?.[0];
  // An empty shell isn't an answer, and saving it would wipe a good copy.
  if (!result?.symbol) throw new Error(`No v7/quote result for ${ticker}`);
  return result;
}

// /v8/finance/chart — OHLC + spark, no crumb needed
type Chart = {
  meta: Record<string, unknown> & {
    currency?: string;
    gmtoffset?: number;
    instrumentType?: string;
    regularMarketPrice?: number;
    regularMarketTime?: number;
    chartPreviousClose?: number;
  };
  timestamp?: number[];
  indicators?: { quote?: Record<string, (number | null)[]>[] };
  events?: {
    dividends?: Record<string, { amount: number; date: number }>;
    splits?: Record<string, { date: number; numerator: number; denominator: number }>;
  };
};

async function rawChart(ticker: string, params: string): Promise<Chart> {
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${params}`;
  const res = await yahoo(url);
  if (!res.ok) throw new Error(`v8/chart ${res.status} for ${ticker}`);
  const result = (await res.json())?.chart?.result?.[0];
  if (!result) throw new Error(`No chart result for ${ticker}`);
  return result;
}

const DAY = 86_400;

/** The date somewhere, going by the exchange's own clock. */
const localDate = (seconds: number, offset = 0) =>
  new Date((seconds + offset) * 1000).toISOString().slice(0, 10);

// ─── Range → Yahoo params ─────────────────────────────────────────────────────

const RANGE_PARAMS: Record<HistoryRange, { range: string; interval: string; limitDays?: number }> =
  {
    "1D": { range: "1d", interval: "5m" },
    "5D": { range: "5d", interval: "15m" },
    "15D": { range: "1mo", interval: "1d", limitDays: 15 },
    "1M": { range: "1mo", interval: "1d" },
    "3M": { range: "3mo", interval: "1d" },
    "6M": { range: "6mo", interval: "1d" },
    YTD: { range: "ytd", interval: "1d" },
    "1Y": { range: "1y", interval: "1d" },
    "5Y": { range: "5y", interval: "1wk" },
    // "max" stands for "from the start": see chartParams.
    All: { range: "max", interval: "1wk" },
    "1H": { range: "60d", interval: "60m" },
    MAX_MO: { range: "max", interval: "1mo" },
  };

/** Yahoo ignores the interval when asked for range=max, so ask for dates instead. */
const chartParams = (range: string, interval: string) =>
  range === "max"
    ? `period1=0&period2=${Math.floor(Date.now() / 1000)}&interval=${interval}`
    : `range=${range}&interval=${interval}`;

// ─── Public API ───────────────────────────────────────────────────────────────

export async function fetchQuote(ticker: string): Promise<Quote> {
  return cached(ticker, "quote", 60, async () => {
    // v8 chart: reliable source for current price via meta + spark data
    const chart = await rawChart(ticker, "range=5d&interval=1d");
    const meta = chart.meta ?? {};
    const rawCloses = chart.indicators?.quote?.[0]?.close ?? [];
    const times = chart.timestamp ?? [];
    const validCloses = rawCloses.filter((v): v is number => v != null && v > 0);
    const spark = validCloses.slice(-5);
    // The last close from before the latest trading day.
    const today = localDate(meta.regularMarketTime ?? times.at(-1) ?? 0, meta.gmtoffset);
    const closeBefore = rawCloses
      .filter((c, i) => c != null && c > 0 && localDate(times[i], meta.gmtoffset) < today)
      .at(-1);

    // v7: best-effort for name + extended fields; silently ignored if it fails
    let q: Record<string, unknown> = {};
    try {
      q = await rawV7Quote(ticker);
    } catch {
      // fall through — chart meta provides the price
    }

    // Resolve a human name: prefer v7 longName, then shortName, then the
    // anonymous search endpoint (works for OEIC fund IDs that v7 omits).
    let name = ((q.longName ?? q.shortName) as string | undefined) ?? "";
    if (!name || name === ticker) {
      try {
        const results = await searchSymbols(ticker);
        const match = results.find((r) => r.ticker === ticker) ?? results[0];
        if (match?.name) name = match.name;
      } catch {
        // leave name empty; falls back to ticker below
      }
    }

    const lastPrice =
      (q.regularMarketPrice as number) ||
      (meta.regularMarketPrice as number) ||
      (validCloses.at(-1) ?? 0);
    // Throwing keeps the last good price instead of saving a zero over it.
    if (!(lastPrice > 0)) throw new Error(`No price for ${ticker}`);

    const prevClose =
      (q.regularMarketPreviousClose as number) ||
      closeBefore ||
      // Before those five days, so only right when there's nothing newer.
      (meta.chartPreviousClose as number) ||
      0;

    return {
      ticker: (q.symbol as string) ?? (meta.symbol as string) ?? ticker,
      name: name || ticker,
      // Preserve the true native currency (e.g. "USD", "EUR", "GBp") so foreign
      // holdings can be FX-converted downstream. Default to "GBp" when the feed
      // omits it, matching the historical UK-listing assumption.
      currency: (meta.currency as string) || "GBp",
      isFund: ["ETF", "MUTUALFUND"].includes(String(q.quoteType ?? meta.instrumentType ?? "")),
      lastPrice,
      prevClose,
      dayLow: (q.regularMarketDayLow as number) || (meta.regularMarketDayLow as number) || 0,
      dayHigh: (q.regularMarketDayHigh as number) || (meta.regularMarketDayHigh as number) || 0,
      yearLow: (q.fiftyTwoWeekLow as number) ?? 0,
      yearHigh: (q.fiftyTwoWeekHigh as number) ?? 0,
      volume: (q.regularMarketVolume as number) ?? 0,
      avgVol3m: (q.averageDailyVolume3Month as number) ?? 0,
      marketTime: new Date(
        (((q.regularMarketTime as number) || (meta.regularMarketTime as number)) ?? 0) * 1000,
      ).toISOString(),
      spark,
    } satisfies Quote;
  });
}

export async function fetchFundamentals(ticker: string): Promise<Fundamentals> {
  return cached(ticker, "fundamentals", 3600, async () => {
    const q = await rawV7Quote(ticker);

    let analyst: Fundamentals["analyst"];
    let sector: string | undefined;

    let targetP: number | undefined;
    let targetHigh: number | undefined;
    let targetLow: number | undefined;

    let evEbitda: number | undefined;
    let revenueGrowth: number | undefined;
    let earningsGrowth: number | undefined;
    let grossMargin: number | undefined;
    let operatingMargin: number | undefined;
    let profitMargin: number | undefined;
    let fcfYield: number | undefined;
    let netDebtEbitda: number | undefined;
    let debtToEquity: number | undefined;
    let currentRatio: number | undefined;
    let roe: number | undefined;
    let pegRatio: number | undefined;
    let summary: Record<string, { raw?: number } | undefined> = {};
    let eps: number | undefined;
    let forwardEps: number | undefined;
    let betaV10: number | undefined;

    {
      const { cookie, crumb } = await getSession();
      const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=assetProfile,recommendationTrend,financialData,defaultKeyStatistics,summaryDetail&crumb=${encodeURIComponent(crumb)}`;
      const res = await yahoo(url, cookie ? { Cookie: cookie } : {});
      // A refusal should keep the last good copy. "Not found" is an answer: funds have none of this.
      if (!res.ok && res.status !== 404) throw new Error(`v10 ${res.status} for ${ticker}`);
      if (res.ok) {
        const json = await res.json();
        const result = json?.quoteSummary?.result?.[0];

        const profileSector = result?.assetProfile?.sector as string | undefined;
        if (profileSector) sector = profileSector;

        // financialData: analyst targets + margins + financial health
        const fd = result?.financialData;
        targetP =
          (fd?.targetMeanPrice?.raw as number | undefined) ??
          (q.targetMeanPrice as number | undefined);
        targetHigh =
          (fd?.targetHighPrice?.raw as number | undefined) ??
          (q.targetHighPrice as number | undefined);
        targetLow =
          (fd?.targetLowPrice?.raw as number | undefined) ??
          (q.targetLowPrice as number | undefined);

        revenueGrowth = fd?.revenueGrowth?.raw as number | undefined;
        earningsGrowth = fd?.earningsGrowth?.raw as number | undefined;
        grossMargin = fd?.grossMargins?.raw as number | undefined;
        operatingMargin = fd?.operatingMargins?.raw as number | undefined;
        profitMargin = fd?.profitMargins?.raw as number | undefined;
        roe = fd?.returnOnEquity?.raw as number | undefined;
        debtToEquity = fd?.debtToEquity?.raw as number | undefined;
        currentRatio = fd?.currentRatio?.raw as number | undefined;

        // FCF yield = freeCashflow / marketCap
        const freeCashflow = fd?.freeCashflow?.raw as number | undefined;
        const mktCapVal = q.marketCap as number | undefined;
        if (freeCashflow != null && mktCapVal && mktCapVal > 0) {
          // Shell reports in dollars, for one, while its market value is in pounds.
          const capCurrency = q.currency === "GBp" ? "GBP" : (q.currency as string | undefined);
          const reportedIn = fd?.financialCurrency as string | undefined;
          const rate =
            reportedIn && capCurrency && reportedIn !== capCurrency
              ? await fetchQuote(`${reportedIn}${capCurrency}=X`).then(
                  (r) => r.lastPrice,
                  () => null,
                )
              : 1;
          if (rate) fcfYield = (freeCashflow * rate) / mktCapVal;
        }

        // Net debt/EBITDA = (totalDebt - totalCash) / ebitda
        const totalDebt = fd?.totalDebt?.raw as number | undefined;
        const totalCash = fd?.totalCash?.raw as number | undefined;
        const ebitda = fd?.ebitda?.raw as number | undefined;
        if (totalDebt != null && totalCash != null && ebitda && ebitda > 0) {
          netDebtEbitda = (totalDebt - totalCash) / ebitda;
        }

        // defaultKeyStatistics: valuation multiples and per-share data
        const dks = result?.defaultKeyStatistics;
        evEbitda = dks?.enterpriseToEbitda?.raw as number | undefined;
        pegRatio = dks?.pegRatio?.raw as number | undefined;
        eps = dks?.trailingEps?.raw as number | undefined;
        forwardEps = dks?.forwardEps?.raw as number | undefined;
        betaV10 = dks?.beta?.raw as number | undefined;

        summary = result?.summaryDetail ?? {};

        const trend = result?.recommendationTrend?.trend?.[0];
        if (trend) {
          analyst = {
            buy: (trend.strongBuy ?? 0) + (trend.buy ?? 0),
            hold: trend.hold ?? 0,
            sell: (trend.sell ?? 0) + (trend.strongSell ?? 0),
            targetHigh: targetHigh ?? 0,
            targetLow: targetLow ?? 0,
          };
        }
      }
    }

    // v7 fallback for targetP if v10 financialData didn't provide it
    if (targetP === undefined) {
      targetP = q.targetMeanPrice as number | undefined;
    }

    // For non-equity asset types (ETF, BOND, FUTURE, etc.) use quoteType as the sector label
    if (!sector) {
      const qt = (q.quoteType as string | undefined) ?? "";
      if (qt && qt !== "EQUITY") sector = qt;
    }

    const tsToDate = (raw: unknown): string | undefined => {
      const n =
        typeof raw === "number"
          ? raw
          : ((raw as Record<string, unknown>)?.raw as number | undefined);
      if (!n || n <= 0) return undefined;
      return new Date(n * 1000).toISOString().slice(0, 10);
    };

    const dividends = await fetchYearOfDividends(ticker);
    const price = q.regularMarketPrice as number | undefined;

    return {
      pe: (q.trailingPE as number | undefined) ?? undefined,
      forwardPe: (q.forwardPE as number | undefined) ?? undefined,
      eps,
      forwardEps,
      pegRatio,
      priceToBook: q.priceToBook as number | undefined,
      mktCap: (q.marketCap as number | undefined) ?? undefined,
      evEbitda,
      divYield: dividends != null && price ? dividends / price : undefined,
      divRateAnnual: dividends ?? undefined,
      exDivDate: tsToDate(summary.exDividendDate ?? q.exDividendDate),
      divPayDate: tsToDate(q.dividendDate),
      payoutRatio: summary.payoutRatio?.raw,
      // Yahoo gives this one as a percentage, unlike the others.
      fiveYearAvgDivYield: summary.fiveYearAvgDividendYield?.raw,
      beta: betaV10 ?? (q.beta as number | undefined) ?? undefined,
      revenueGrowth,
      earningsGrowth,
      grossMargin,
      operatingMargin,
      profitMargin,
      fcfYield,
      netDebtEbitda,
      debtToEquity,
      currentRatio,
      roe,
      targetP,
      sector,
      analyst,
    } satisfies Fundamentals;
  });
}

/**
 * What a share or fund actually paid over the last year, in the currency it trades in. Yahoo's own
 * yearly figure is in the currency it was declared in, and missing for most funds.
 */
async function fetchYearOfDividends(ticker: string): Promise<number | null> {
  try {
    const chart = await rawChart(ticker, "range=1y&interval=1d&events=div");
    const yearAgo = Date.now() / 1000 - 365 * DAY;
    return Object.values(chart.events?.dividends ?? {})
      .filter((d) => d.date >= yearAgo)
      .reduce((sum, d) => sum + d.amount, 0);
  } catch {
    return null;
  }
}

export type Split = { date: string; ratio: number };

/** Share splits after a date. A 10-for-1 split has a ratio of 10. */
export async function fetchSplits(ticker: string, since: string): Promise<Split[]> {
  const from = Math.floor(Date.parse(since) / 1000);
  if (!Number.isFinite(from) || Date.now() / 1000 - from < DAY) return [];
  return cached(`${ticker}:splits:${since}`, "history", DAY, async () => {
    const chart = await rawChart(
      ticker,
      `period1=${from}&period2=${Math.floor(Date.now() / 1000)}&interval=1d&events=split`,
    );
    return Object.values(chart.events?.splits ?? {})
      .map((x) => ({
        date: localDate(x.date, chart.meta.gmtoffset),
        ratio: x.numerator / x.denominator,
      }))
      .filter((x) => x.date > since && x.ratio > 0 && Number.isFinite(x.ratio))
      .sort((a, b) => a.date.localeCompare(b.date));
  });
}

export async function fetchEarnings(ticker: string): Promise<EarningsData> {
  return cached(ticker, "earnings", 3600, async () => {
    const { cookie, crumb } = await getSession();
    const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=calendarEvents,earnings,earningsTrend&crumb=${encodeURIComponent(crumb)}`;
    const res = await yahoo(url, cookie ? { Cookie: cookie } : {});

    if (res.status === 404) return { quarters: [] } satisfies EarningsData;
    if (!res.ok) throw new Error(`v10 earnings ${res.status} for ${ticker}`);

    const json = await res.json();
    const result = json?.quoteSummary?.result?.[0];
    if (!result) return { quarters: [] } satisfies EarningsData;

    // Next earnings date
    const earningsDates = (result?.calendarEvents?.earnings?.earningsDate ?? []) as unknown[];
    const nextTs = earningsDates[0]?.raw as number | undefined;
    const nextEarningsDate = nextTs
      ? new Date(nextTs * 1000).toISOString().slice(0, 10)
      : undefined;

    // EPS actuals + estimates from earnings.earningsChart.quarterly
    const earningsChart = (result?.earnings?.earningsChart?.quarterly ?? []) as unknown[];
    const epsByLabel = new Map<string, { actual?: number; estimate?: number }>();
    for (const q of earningsChart) {
      epsByLabel.set(q.date as string, {
        actual: q.actual?.raw as number | undefined,
        estimate: q.estimate?.raw as number | undefined,
      });
    }

    // Revenue from earnings.financialsChart.quarterly
    const quarterly = (result?.earnings?.financialsChart?.quarterly ?? []) as unknown[];

    const quarters: EarningsData["quarters"] = quarterly.slice(-8).map((q) => {
      const label = (q.date as string) ?? "";
      const revenue = (q.revenue?.raw as number | undefined) ?? undefined;
      const eps = epsByLabel.get(label)?.actual ?? undefined;
      const epsEstimate = epsByLabel.get(label)?.estimate ?? undefined;
      return { label, revenue, eps, epsEstimate };
    });

    return { nextEarningsDate, quarters } satisfies EarningsData;
  });
}

export async function fetchHistory(ticker: string, range: HistoryRange = "6M"): Promise<OHLCBar[]> {
  const { range: r, interval, limitDays } = RANGE_PARAMS[range];
  // Charts within a day have to keep up with the price beside them.
  const ttl = range === "1D" ? 60 : range === "5D" ? 300 : 3600;
  return cached(`${ticker}:${range}`, "history", ttl, async () => {
    const chart = await rawChart(ticker, chartParams(r, interval));
    const { meta, timestamp: times = [] } = chart;
    const q = chart.indicators?.quote?.[0] ?? {};
    const bars: OHLCBar[] = times
      .map((ts, i) => ({
        ts: ts * 1000,
        open: q.open?.[i] ?? 0,
        high: q.high?.[i] ?? 0,
        low: q.low?.[i] ?? 0,
        close: q.close?.[i] ?? 0,
        volume: q.volume?.[i] ?? 0,
      }))
      .filter((bar) => bar.close > 0);

    // After hours Yahoo leaves the latest day blank, though it knows the price.
    const { regularMarketPrice: price, regularMarketTime: at, gmtoffset } = meta;
    const last = times.at(-1);
    if (interval === "1d" && price && at && last && bars.at(-1)?.ts !== last * 1000)
      if (localDate(at, gmtoffset) === localDate(last, gmtoffset))
        bars.push({
          ts: last * 1000,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
        });

    if (limitDays) {
      const cutoff = Date.now() - limitDays * DAY * 1000;
      return bars.filter((b) => b.ts >= cutoff);
    }
    return bars;
  });
}

/** The close at the end of last year, which is where year-to-date starts from. */
export async function fetchYearStart(ticker: string): Promise<number | null> {
  const year = new Date().getUTCFullYear();
  return fetchCloseOn(ticker, `${year - 1}-12-31`);
}

/** The close on a day, or on the last trading day before it. */
export async function fetchCloseOn(ticker: string, date: string): Promise<number | null> {
  // A past close doesn't change, but today's does.
  const old = Date.now() - Date.parse(date) > 3 * DAY * 1000;
  return cached(`${ticker}:${date}`, "history", old ? 30 * DAY : 600, async () => {
    const midnight = Date.parse(`${date}T00:00:00Z`) / 1000;
    const chart = await rawChart(
      ticker,
      `period1=${midnight - 10 * DAY}&period2=${midnight + 2 * DAY}&interval=1d`,
    );
    const { regularMarketPrice: price, regularMarketTime: at, gmtoffset } = chart.meta;
    const closes = chart.indicators?.quote?.[0]?.close ?? [];
    const times = chart.timestamp ?? [];
    for (let i = times.length - 1; i >= 0; i--) {
      const on = localDate(times[i], gmtoffset);
      if (on > date) continue;
      const close = closes[i];
      if (close && close > 0) return close;
      if (price && at && localDate(at, gmtoffset) === on) return price;
    }
    return null;
  });
}

export async function fetchNews(ticker: string): Promise<NewsItem[]> {
  return cached(ticker, "news", 3600, async () => {
    const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(ticker)}&newsCount=10&quotesCount=0`;
    const res = await yahoo(url);
    if (!res.ok) throw new Error(`news ${res.status} for ${ticker}`);
    const json = await res.json();
    const items = (json?.news ?? []) as unknown[];
    return items.map((n) => ({
      date: new Date((n.providerPublishTime ?? 0) * 1000).toISOString().slice(0, 10),
      source: (n.publisher as string) ?? "",
      title: (n.title as string) ?? "",
      url: (n.link as string) ?? "",
    })) satisfies NewsItem[];
  });
}

// Curated tickers for the public ticker tape header
const TICKER_TAPE_SYMBOLS = [
  "AAPL",
  "MSFT",
  "NVDA",
  "GOOGL",
  "AMZN",
  "^GSPC",
  "^FTSE",
  "^IXIC",
  "BTC-USD",
  "ETH-USD",
];

export async function fetchTickerTape(): Promise<
  Array<{ ticker: string; name: string; last: number; changePct: number }>
> {
  const results = await Promise.allSettled(TICKER_TAPE_SYMBOLS.map(fetchQuote));
  return results
    .filter((r): r is PromiseFulfilledResult<Quote> => r.status === "fulfilled")
    .map((r) => {
      const q = r.value;
      const changePct = q.prevClose > 0 ? ((q.lastPrice - q.prevClose) / q.prevClose) * 100 : 0;
      return { ticker: q.ticker, name: q.name, last: q.lastPrice, changePct };
    });
}

// No cache — live search for the Add-holding dialog
export async function searchSymbols(query: string): Promise<SearchResult[]> {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`;
  const res = await yahoo(url);
  if (!res.ok) return [];
  const json = await res.json();
  const quotes = (json?.quotes ?? []) as unknown[];
  return londonFirst(
    quotes
      .filter((q) => q.symbol && (q.longname || q.shortname))
      .map((q) => ({
        ticker: q.symbol as string,
        name: ((q.longname || q.shortname) as string).replace(/\s{2,}/g, " ").trim(),
        exchange: (q.exchDisp as string) ?? "",
        kind: (q.quoteType as string) ?? "",
      })),
  );
}
