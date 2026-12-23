import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import {
  Fragment,
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
  type ComponentProps,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Sector,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ACTIVE_DOT, DotBar, DotGridPattern, DotLoader, endDot } from "@/components/Dots";
import { AppShell } from "@/components/AppShell";
import {
  AddHoldingDialog,
  RowActions,
  TradeDialog,
  type TradeTarget,
} from "@/components/HoldingDialogs";
import { RemoveHoldingDialog } from "@/components/PurchaseDialogs";
import { ChartSkeleton } from "@/components/Skeletons";
import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableNumericCell,
} from "@/components/ui/table";

import {
  getBenchmarkHistory,
  getPortfolio,
  getPortfolioHistory,
  getPortfolioReturns,
} from "@/fns/holdings";
import {
  CHART_TICK,
  CHART_TOOLTIP_ITEM,
  CHART_TOOLTIP_LABEL,
  CHART_TOOLTIP_STYLE,
  PALETTE,
  getSectorColor,
} from "@/lib/chart-theme";
import { compute, type Bucket } from "@stocktracker/shared";
import { UnpricedNote } from "@/components/UnpricedNote";
import { dirClass, fmtAxisGBP, fmtGBP, fmtGBPSigned, fmtPct, fmtPrice } from "@/lib/format";

export const Route = createFileRoute("/dashboard")({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData({
      queryKey: ["portfolio"],
      queryFn: () => getPortfolio(),
    }),
  head: () => ({
    meta: [
      { title: "Summary — StockTracker" },
      {
        name: "description",
        content: "Portfolio performance, allocation and live holdings table.",
      },
    ],
  }),
  component: SummaryPage,
});

type Range = "1D" | "5D" | "15D" | "1M" | "6M" | "YTD" | "1Y" | "All";
const RANGES: Range[] = ["1D", "5D", "15D", "1M", "6M", "YTD", "1Y", "All"];

// Trailing windows shown in the "Returns by period" strip. Must match
// RETURN_PERIODS in server/services/portfolio.ts.
const PERF_PERIODS = ["1W", "1M", "6M", "1Y", "3Y"] as const;

type PeriodReturn = {
  period: string;
  pct: number;
  gbp: number;
  covered: number;
  total: number;
};

const BENCHMARKS = [
  { label: "vs Index…", ticker: "" },
  { label: "S&P 500", ticker: "^GSPC" },
  { label: "FTSE 100", ticker: "^FTSE" },
  { label: "Nasdaq", ticker: "^IXIC" },
  { label: "Dow Jones", ticker: "^DJI" },
  { label: "MSCI World", ticker: "URTH" },
  { label: "Vanguard FTSE All-World", ticker: "VWRL.L" },
] as const;

// ─── Shared Recharts theme (brand tokens, no yellow) ─────────────────────────
const CHART_GRID = "var(--hairline)";
const CHART_UP = "var(--up)";
const CHART_DOWN = "var(--down)";

/** The eight that moved most, lowest first. More than that don't fit. */
const biggest = (moves: { name: string; pct: number }[]) =>
  [...moves]
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, 8)
    .sort((a, b) => a.pct - b.pct);
const shortName = (name: string) => (name.length > 18 ? `${name.slice(0, 17).trimEnd()}…` : name);

function SummaryPage() {
  const { data: portfolio } = useQuery({
    queryKey: ["portfolio"],
    queryFn: () => getPortfolio(),
  });

  const holdings = useMemo(() => portfolio?.holdings ?? [], [portfolio]);
  const cashGBP = portfolio?.cashGBP ?? 0;
  const realisedGL = portfolio?.realisedGL ?? 0;

  const p = useMemo(() => compute(holdings, cashGBP), [holdings, cashGBP]);
  const [range, setRange] = useState<Range>("1Y");
  // Read after the first render, which has to match what the server drew.
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("st-default-range") ?? "null");
      if ((RANGES as readonly unknown[]).includes(stored)) setRange(stored as Range);
    } catch {
      /* ignore a value we can't read */
    }
  }, []);

  const { data: history = [], isFetching: historyFetching } = useQuery({
    queryKey: ["portfolio-history", range],
    queryFn: () => getPortfolioHistory({ data: { range } }),
    enabled: holdings.length > 0,
  });

  const { data: periodReturns = [], isFetching: returnsFetching } = useQuery({
    queryKey: ["portfolio-returns"],
    queryFn: () => getPortfolioReturns(),
    enabled: holdings.length > 0,
    staleTime: 5 * 60_000,
  });

  const [benchmark, setBenchmark] = useState("");

  const { data: benchmarkRaw = [] } = useQuery({
    queryKey: ["benchmark", benchmark, range],
    queryFn: () => getBenchmarkHistory({ data: { ticker: benchmark, range } }),
    enabled: !!benchmark,
    staleTime: 5 * 60_000,
  });

  const [addOpen, setAddOpen] = useState(false);
  const [tradeTarget, setTradeTarget] = useState<TradeTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TradeTarget | null>(null);

  // Portfolio chart zoom state
  const [perfRefLeft, setPerfRefLeft] = useState<number | null>(null);
  const [perfRefRight, setPerfRefRight] = useState<number | null>(null);
  const [perfZoomDomain, setPerfZoomDomain] = useState<[number, number] | null>(null);
  const perfSelecting = useRef(false);

  const perfHistory = perfZoomDomain
    ? history.filter((h) => h.ts >= perfZoomDomain[0] && h.ts <= perfZoomDomain[1])
    : history;

  const mergedHistory = useMemo(() => {
    if (!benchmark || !benchmarkRaw.length || !perfHistory.length) return perfHistory;
    return perfHistory.map((pt) => {
      let lo = 0,
        hi = benchmarkRaw.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (benchmarkRaw[mid].ts < pt.ts) lo = mid + 1;
        else hi = mid;
      }
      const left = benchmarkRaw[Math.max(0, lo - 1)];
      const right = benchmarkRaw[lo];
      const nearest = Math.abs(left.ts - pt.ts) <= Math.abs(right.ts - pt.ts) ? left : right;
      return { ...pt, benchValue: nearest.value };
    });
  }, [perfHistory, benchmarkRaw, benchmark]);

  const allValues = mergedHistory.length
    ? [
        ...mergedHistory.map((h) => h.value),
        ...mergedHistory.map((h) => h.cost),
        ...(benchmark
          ? mergedHistory.map((h) => (h as { benchValue?: number }).benchValue ?? h.value)
          : []),
      ]
    : [];
  // Room above and below in proportion, so a small portfolio isn't a flat line.
  const pad = allValues.length
    ? Math.max(
        (Math.max(...allValues) - Math.min(...allValues)) * 0.1,
        Math.max(...allValues) * 0.01,
      )
    : 0;
  const perfYMin = allValues.length ? Math.max(0, Math.min(...allValues) - pad) : ("auto" as const);
  const perfYMax = allValues.length ? Math.max(...allValues) + pad : ("auto" as const);

  const handlePerfMouseMove = useCallback((e: { activeLabel?: number }) => {
    if (perfSelecting.current && e?.activeLabel != null) {
      setPerfRefRight(e.activeLabel);
    }
  }, []);

  const handlePerfMouseDown = useCallback((e: { activeLabel?: number }) => {
    if (e?.activeLabel != null) {
      perfSelecting.current = true;
      setPerfRefLeft(e.activeLabel);
      setPerfRefRight(null);
    }
  }, []);

  const handlePerfMouseUp = useCallback(() => {
    if (
      perfSelecting.current &&
      perfRefLeft != null &&
      perfRefRight != null &&
      perfRefLeft !== perfRefRight
    ) {
      const l = Math.min(perfRefLeft, perfRefRight);
      const r = Math.max(perfRefLeft, perfRefRight);
      if (r > l) setPerfZoomDomain([l, r]);
    }
    perfSelecting.current = false;
    setPerfRefLeft(null);
    setPerfRefRight(null);
  }, [perfRefLeft, perfRefRight]);

  const sectorData = useMemo(() => {
    const groups = new Map<string, number>();
    p.rows
      .filter((r) => r.priced)
      .forEach((r) => {
        const key = r.bucket === "Fund" ? "Funds" : r.sector || "Other";
        groups.set(key, (groups.get(key) ?? 0) + r.marketValueGBP);
      });
    return Array.from(groups, ([name, value]) => ({
      name,
      value,
      color: getSectorColor(name),
    }));
  }, [p.rows]);

  const stockData = useMemo(
    () =>
      p.rows
        .filter((r) => r.priced)
        .map((r, i) => ({
          ticker: r.ticker.replace(".L", ""),
          name: r.name,
          value: +r.marketValueGBP.toFixed(2),
          color: PALETTE[i % PALETTE.length],
        })),
    [p.rows],
  );

  const moversData = useMemo(
    () =>
      biggest(p.rows.map((r) => ({ name: shortName(r.name), pct: +r.dayChangePct.toFixed(2) }))),
    [p.rows],
  );

  const ytdMoversData = useMemo(
    () =>
      biggest(p.rows.map((r) => ({ name: shortName(r.name), pct: +(r.ytdPct ?? 0).toFixed(2) }))),
    [p.rows],
  );

  const visibleRows = p.rows;

  const grouped = useMemo(() => {
    const order: Bucket[] = ["Fund", "Stock"];
    return order
      .map((b) => ({ bucket: b, rows: visibleRows.filter((r) => r.bucket === b) }))
      .filter((g) => g.rows.length);
  }, [visibleRows]);

  const lastValue = history.at(-1)?.value ?? 0;
  // The performance history leaves out cash, so compare it with the cost of the holdings alone.
  const gainPct = history.length && p.cost > 0 ? (lastValue / p.cost - 1) * 100 : null;

  return (
    <AppShell>
      {/* Page header */}
      <div className="mb-8">
        <h1 className="text-4xl font-medium tracking-[-0.02em] text-text-strong">Summary</h1>
      </div>

      {/* HERO: KPI + performance chart */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
        <div className="rounded-sm border border-hairline bg-surface p-6">
          <div className="eyebrow text-text-muted">Total portfolio value</div>
          <div className="num mt-2 text-[40px] font-medium leading-none text-text-strong">
            {fmtGBP(p.totalValue)}
          </div>
          {holdings.length === 0 && (
            <div className="mt-1 text-xs text-text-muted">No holdings yet</div>
          )}
          <UnpricedNote rows={p.unpriced} />

          <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-hairline pt-5">
            <KpiRow label="Market value" value={fmtGBP(p.marketValue)} />
            <KpiRow label="Cash" value={fmtGBP(cashGBP)} />
            <KpiRow
              label="Day change"
              value={fmtGBPSigned(p.dayChangeGBP)}
              sub={fmtPct(p.dayChangePct)}
              tone={p.dayChangeGBP}
            />
            <KpiRow
              label="Gain on holdings"
              value={fmtGBPSigned(p.unrealisedGL)}
              sub={fmtPct(p.unrealisedPct)}
              tone={p.unrealisedGL}
            />
            <KpiRow label="Gain from sales" value={fmtGBPSigned(realisedGL)} tone={realisedGL} />
            <KpiRow label="Cost" value={fmtGBP(p.cost)} />
          </div>
        </div>

        <div className="rounded-sm border border-hairline bg-surface p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="eyebrow text-text-muted">Performance</div>
              <div className="mt-1 flex items-baseline gap-3">
                <div className="num text-2xl font-semibold text-text-strong">
                  {historyFetching && history.length === 0 ? (
                    <span className="inline-block h-7 w-28 animate-pulse rounded bg-[var(--surface-elevated)] align-middle" />
                  ) : history.length ? (
                    fmtGBP(lastValue)
                  ) : (
                    "—"
                  )}
                </div>
                {gainPct !== null && (
                  <div className={`num text-sm font-medium ${dirClass(gainPct)}`}>
                    {fmtPct(gainPct)} vs cost
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 self-end sm:self-auto">
              {perfZoomDomain && (
                <button
                  onClick={() => setPerfZoomDomain(null)}
                  className="rounded px-2 py-1 text-xs border border-hairline text-[var(--primary)] hover:bg-canvas transition-colors"
                >
                  ↺ Reset
                </button>
              )}
              <select
                aria-label="Compare with an index"
                value={benchmark}
                onChange={(e) => setBenchmark(e.target.value)}
                className="num cursor-pointer rounded-md border border-hairline bg-[var(--surface-elevated)] px-2 py-1 text-xs text-text-muted transition-colors hover:text-text-body"
              >
                {BENCHMARKS.map((b) => (
                  <option key={b.ticker} value={b.ticker}>
                    {b.label}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-4 gap-0.5 rounded-sm sm:grid-cols-8 bg-[var(--surface-elevated)] p-1">
                {RANGES.map((r) => (
                  <button
                    key={r}
                    onClick={() => {
                      setRange(r);
                      setPerfZoomDomain(null);
                    }}
                    className={`rounded-xs px-2 py-1 font-mono text-xs tabular-nums transition-colors text-center ${
                      range === r
                        ? "bg-[var(--primary)] text-[var(--on-primary)]"
                        : "text-text-muted hover:text-text-body"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="relative mt-4 h-[280px] select-none cursor-crosshair">
            {historyFetching && perfHistory.length === 0 && (
              <div className="absolute inset-0 z-10">
                <ChartSkeleton height={280} />
              </div>
            )}
            {!historyFetching && perfHistory.length === 0 && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-lg bg-canvas/80 backdrop-blur-sm">
                <DotLoader size={40} className="opacity-40 [&_.dot-wave]:animate-none" />
                <p className="text-sm font-medium text-text-muted">
                  {holdings.length ? "No prices for this period" : "Nothing to show yet"}
                </p>
                <p className="text-[13px] text-text-muted">
                  {holdings.length
                    ? "Try a longer one."
                    : "Add a holding and your chart starts here."}
                </p>
              </div>
            )}
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={mergedHistory}
                margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
                onMouseMove={handlePerfMouseMove}
                onMouseDown={handlePerfMouseDown}
                onMouseUp={handlePerfMouseUp}
                onMouseLeave={() => {
                  if (perfSelecting.current) {
                    perfSelecting.current = false;
                    setPerfRefLeft(null);
                    setPerfRefRight(null);
                  }
                }}
              >
                <defs>
                  <DotGridPattern />
                  <linearGradient id="perfGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--text-strong)" stopOpacity={0.08} />
                    <stop offset="100%" stopColor="var(--text-strong)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="none" fill="url(#dot-grid)" />
                <XAxis
                  dataKey="ts"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={(t) => {
                    const d = new Date(t);
                    if (range === "1D" || range === "5D")
                      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
                    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
                  }}
                  tick={CHART_TICK}
                  axisLine={{ stroke: CHART_GRID }}
                  tickLine={false}
                  minTickGap={48}
                />
                <YAxis
                  domain={[perfYMin, perfYMax]}
                  tickFormatter={fmtAxisGBP}
                  tick={CHART_TICK}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <Tooltip
                  cursor={{
                    stroke: "var(--brand-periwinkle)",
                    strokeWidth: 1,
                    strokeDasharray: "3 3",
                  }}
                  contentStyle={CHART_TOOLTIP_STYLE}
                  labelStyle={CHART_TOOLTIP_LABEL}
                  itemStyle={CHART_TOOLTIP_ITEM}
                  labelFormatter={(t) => new Date(t as number).toLocaleString("en-GB")}
                  formatter={(v: number, name: string) => [
                    fmtGBP(v),
                    name === "benchValue"
                      ? (BENCHMARKS.find((b) => b.ticker === benchmark)?.label ?? "Benchmark")
                      : name === "cost"
                        ? "Cost"
                        : "Portfolio",
                  ]}
                />
                <Line
                  type="stepAfter"
                  dataKey="cost"
                  stroke="var(--down)"
                  strokeWidth={1}
                  strokeDasharray="4 4"
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="value"
                  activeDot={ACTIVE_DOT}
                  dot={endDot(mergedHistory.length)}
                  stroke="var(--text-strong)"
                  strokeWidth={2}
                  fill="url(#perfGrad)"
                  isAnimationActive={false}
                />
                {benchmark && (
                  <Line
                    type="monotone"
                    dataKey="benchValue"
                    stroke="#c98f5a"
                    strokeWidth={1.5}
                    strokeDasharray="5 3"
                    dot={false}
                    isAnimationActive={false}
                    name="benchValue"
                  />
                )}
                {perfRefLeft != null && perfRefRight != null && perfRefLeft !== perfRefRight && (
                  <ReferenceArea
                    x1={Math.min(perfRefLeft, perfRefRight)}
                    x2={Math.max(perfRefLeft, perfRefRight)}
                    fill="var(--brand-periwinkle)"
                    fillOpacity={0.12}
                    stroke="var(--brand-periwinkle)"
                    strokeOpacity={0.4}
                    strokeWidth={1}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-3 text-[13px] text-text-muted">
            What your shares were worth each day, with what they cost as the dashed line. Cash
            isn&rsquo;t counted, so both drop when you sell.
          </p>
        </div>
      </section>

      {/* RETURNS BY PERIOD */}
      <section className="mt-8 overflow-hidden rounded-sm border border-hairline bg-surface">
        <div className="border-b border-hairline px-6 py-4">
          <h2 className="text-lg font-semibold tracking-[-0.01em] text-text-strong">
            Returns by period
          </h2>
          <p className="mt-1 text-xs text-text-muted">
            How much what you own now has moved over each period. Leaves out cash.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-px bg-[var(--hairline)] sm:grid-cols-5">
          {PERF_PERIODS.map((period) => (
            <PeriodReturnTile
              key={period}
              period={period}
              data={periodReturns.find((r) => r.period === period)}
              loading={returnsFetching && periodReturns.length === 0}
            />
          ))}
        </div>
      </section>

      {/* CHART GRID */}
      {p.marketValue > 0 && (
        <section className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
          <Card title="Sector breakdown" subtitle="By market value">
            <div className="h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    rootTabIndex={-1}
                    data={sectorData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={42}
                    outerRadius={78}
                    paddingAngle={1}
                    stroke="var(--surface-card)"
                    strokeWidth={2}
                    activeShape={(props: object) => (
                      <Sector {...(props as ComponentProps<typeof Sector>)} />
                    )}
                  >
                    {sectorData.map((s) => (
                      <Cell key={s.name} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    itemStyle={CHART_TOOLTIP_ITEM}
                    labelStyle={CHART_TOOLTIP_LABEL}
                    formatter={(v: number, _n, item) => [fmtGBP(v), item?.payload?.name]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto text-[13px]">
              {sectorData.map((s) => (
                <li key={s.name} className="flex items-center gap-2 truncate">
                  <span className="size-2 rounded-full shrink-0" style={{ background: s.color }} />
                  <span className="truncate text-text-muted">{s.name}</span>
                  <span className="num ml-auto text-text-body">
                    {p.marketValue > 0 ? ((s.value / p.marketValue) * 100).toFixed(1) : "0.0"}%
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Stock breakdown" subtitle="Market value per holding">
            <div className="h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    rootTabIndex={-1}
                    data={stockData}
                    dataKey="value"
                    nameKey="ticker"
                    innerRadius={42}
                    outerRadius={78}
                    paddingAngle={1}
                    stroke="var(--surface-card)"
                    strokeWidth={2}
                    activeShape={(props: object) => (
                      <Sector {...(props as ComponentProps<typeof Sector>)} />
                    )}
                  >
                    {stockData.map((s) => (
                      <Cell key={s.ticker} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    itemStyle={CHART_TOOLTIP_ITEM}
                    labelStyle={CHART_TOOLTIP_LABEL}
                    formatter={(v: number, _n, item) => [fmtGBP(v), item?.payload?.name]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="mt-3 max-h-48 space-y-1.5 overflow-y-auto text-[13px]">
              {stockData.map((s) => (
                <li key={s.ticker} className="flex items-center gap-2 truncate">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: s.color }} />
                  <span className="truncate text-text-muted">{s.name}</span>
                  <span className="num ml-auto text-text-body">
                    {p.marketValue > 0 ? ((s.value / p.marketValue) * 100).toFixed(1) : "0.0"}%
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Top movers (Day)" subtitle="Day change %">
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={moversData}
                  layout="vertical"
                  margin={{ top: 4, right: 18, left: 12, bottom: 0 }}
                >
                  <XAxis type="number" hide />
                  <YAxis
                    dataKey="name"
                    type="category"
                    width={110}
                    tick={CHART_TICK}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    itemStyle={CHART_TOOLTIP_ITEM}
                    labelStyle={CHART_TOOLTIP_LABEL}
                    formatter={(v: number) => [`${v >= 0 ? "+" : ""}${v.toFixed(2)}%`, "Day"]}
                    cursor={{ fill: "rgba(0,0,0,0.04)" }}
                  />
                  <ReferenceLine x={0} stroke={CHART_GRID} />
                  <Bar dataKey="pct" shape={DotBar}>
                    {moversData.map((m) => (
                      <Cell key={m.name} fill={m.pct >= 0 ? CHART_UP : CHART_DOWN} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card title="Top movers (YTD)" subtitle="Year to date (%)">
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={ytdMoversData}
                  layout="vertical"
                  margin={{ top: 4, right: 18, left: 12, bottom: 0 }}
                >
                  <XAxis type="number" hide />
                  <YAxis
                    dataKey="name"
                    type="category"
                    width={110}
                    tick={CHART_TICK}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    itemStyle={CHART_TOOLTIP_ITEM}
                    labelStyle={CHART_TOOLTIP_LABEL}
                    formatter={(v: number) => [`${v >= 0 ? "+" : ""}${v.toFixed(2)}%`, "YTD"]}
                    cursor={{ fill: "rgba(0,0,0,0.04)" }}
                  />
                  <ReferenceLine x={0} stroke={CHART_GRID} />
                  <Bar dataKey="pct" shape={DotBar}>
                    {ytdMoversData.map((m) => (
                      <Cell key={m.name} fill={m.pct >= 0 ? CHART_UP : CHART_DOWN} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </section>
      )}

      {/* HOLDINGS TABLE */}
      <section className="mt-8 rounded-sm border border-hairline bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.01em] text-text-strong">Holdings</h2>
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="size-4" />
              Add holding
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table className="min-w-[800px]">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6 text-[var(--brand-periwinkle)]" rowSpan={2}>
                  Name
                </TableHead>
                <TableHead className="text-right" rowSpan={2}>
                  Units held
                </TableHead>
                <TableHead className="text-right" rowSpan={2}>
                  Price
                </TableHead>
                <TableHead className="text-right" rowSpan={2}>
                  Value (£)
                </TableHead>
                <TableHead className="text-right" rowSpan={2}>
                  Cost (£)
                </TableHead>
                <TableHead className="text-center border-l border-[var(--hairline)]" colSpan={2}>
                  Gain / loss
                </TableHead>
                <TableHead className="text-right pr-6" rowSpan={2}>
                  Actions
                </TableHead>
              </TableRow>
              <TableRow>
                <TableHead className="text-center border-l border-[var(--hairline)]">£</TableHead>
                <TableHead className="text-center">%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {grouped.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="px-6 py-10 text-center text-text-muted">
                    No holdings yet. Press “Add holding” to put in your first one.
                  </TableCell>
                </TableRow>
              )}
              {grouped.map((g) => (
                <Fragment key={g.bucket}>
                  <TableRow
                    className={
                      g.bucket === "Fund"
                        ? "bg-[var(--surface-elevated)] hover:bg-[var(--surface-elevated)]"
                        : "bg-[var(--surface-elevated)] hover:bg-[var(--surface-elevated)]"
                    }
                  >
                    <TableCell
                      colSpan={8}
                      className={`px-6 py-2 font-mono text-[13px] font-semibold ${
                        g.bucket === "Fund"
                          ? "text-[var(--brand-periwinkle)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    >
                      {g.bucket === "Stock" ? "Stocks" : "Funds"} · {g.rows.length}
                    </TableCell>
                  </TableRow>
                  {g.rows.map((r) => {
                    const unitsFmt = new Intl.NumberFormat("en-GB", {
                      minimumFractionDigits: 0,
                      maximumFractionDigits: 4,
                    }).format(r.units);
                    return (
                      <TableRow key={r.ticker}>
                        <TableCell className="sticky left-0 z-[1] max-w-[150px] bg-surface pl-4 sm:max-w-none sm:pl-6">
                          <Link
                            to="/fundamentals"
                            search={{ ticker: r.ticker }}
                            className="block font-medium leading-tight text-text-strong hover:text-[var(--primary)]"
                          >
                            {r.name}
                          </Link>
                          <span className="font-mono text-[13px] text-text-muted">{r.ticker}</span>
                          {r.priced && (
                            <div className="num mt-0.5 whitespace-nowrap text-[13px] text-text-body sm:hidden">
                              {fmtGBP(r.marketValueGBP)}{" "}
                              <span className={dirClass(r.unrealisedPct)}>
                                {fmtPct(r.unrealisedPct, 1)}
                              </span>
                            </div>
                          )}
                        </TableCell>
                        <TableNumericCell className="text-text-body">{unitsFmt}</TableNumericCell>
                        <TableNumericCell className="text-text-body">
                          {r.lastPrice > 0 ? fmtPrice(r.lastPrice, r.currency) : "—"}
                        </TableNumericCell>
                        <TableNumericCell className="text-text-body">
                          {r.priced ? fmtGBP(r.marketValueGBP) : "—"}
                        </TableNumericCell>
                        <TableNumericCell className="text-text-body">
                          {fmtGBP(r.costGBP)}
                        </TableNumericCell>
                        <TableNumericCell
                          className={`border-l border-[var(--hairline)] ${dirClass(r.unrealisedGL)}`}
                        >
                          {r.priced ? fmtGBPSigned(r.unrealisedGL) : "—"}
                        </TableNumericCell>
                        <TableNumericCell className={dirClass(r.unrealisedPct)}>
                          {r.priced ? fmtPct(r.unrealisedPct) : "—"}
                        </TableNumericCell>
                        <TableCell className="bg-surface pr-4 md:sticky md:right-0 md:z-[1]">
                          <RowActions
                            holding={r}
                            onTrade={setTradeTarget}
                            onRemove={setDeleteTarget}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </Fragment>
              ))}
            </TableBody>
            {grouped.length > 0 && (
              <TableFooter>
                <TableRow className="border-t-2 border-hairline">
                  <TableCell className="pl-6 font-mono text-[13px] font-semibold text-[var(--brand-periwinkle)]">
                    Total
                  </TableCell>
                  <TableCell />
                  <TableCell />
                  <TableNumericCell className="font-medium text-text-strong">
                    {fmtGBP(p.marketValue)}
                  </TableNumericCell>
                  <TableNumericCell className="font-medium text-text-strong">
                    {fmtGBP(p.cost)}
                  </TableNumericCell>
                  <TableNumericCell
                    className={`border-l border-[var(--hairline)] font-medium ${dirClass(p.unrealisedGL)}`}
                  >
                    {fmtGBPSigned(p.unrealisedGL)}
                  </TableNumericCell>
                  <TableNumericCell className={`font-medium ${dirClass(p.unrealisedPct)}`}>
                    {fmtPct(p.unrealisedPct)}
                  </TableNumericCell>
                  <TableCell className="pr-4" />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </div>
      </section>

      <AddHoldingDialog open={addOpen} onClose={() => setAddOpen(false)} />
      <TradeDialog target={tradeTarget} onClose={() => setTradeTarget(null)} />
      <RemoveHoldingDialog
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onSell={setTradeTarget}
      />
    </AppShell>
  );
}

function KpiRow({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: number;
}) {
  return (
    <div>
      <div className="text-[13px] text-text-muted">{label}</div>
      <div
        className={`num mt-1 text-base font-semibold ${tone === undefined ? "text-text-body" : dirClass(tone)}`}
      >
        {value}
      </div>
      {sub && (
        <div
          className={`num text-[13px] ${tone === undefined ? "text-text-muted" : dirClass(tone)}`}
        >
          {sub}
        </div>
      )}
    </div>
  );
}

function PeriodReturnTile({
  period,
  data,
  loading,
}: {
  period: string;
  data?: PeriodReturn;
  loading: boolean;
}) {
  // Stacked as label-left / figures-right rows on mobile, as columns from sm up.
  const shell = "flex items-baseline justify-between gap-3 bg-surface px-6 py-4 sm:block sm:py-5";

  if (loading) {
    return (
      <div className={shell}>
        <div className="eyebrow text-text-muted">{period}</div>
        <div className="sm:mt-2">
          <div className="h-[22px] w-20 animate-pulse rounded bg-[var(--surface-elevated)]" />
          <div className="mt-1.5 h-3 w-16 animate-pulse rounded bg-[var(--surface-elevated)]" />
        </div>
      </div>
    );
  }

  // A window is unreported when no holding has price history reaching back
  // that far — a portfolio of recent listings has no honest 3Y figure.
  const unavailable = !data || data.covered === 0;
  const partial = !unavailable && data.covered < data.total;

  return (
    <div
      className={shell}
      title={unavailable ? `Not enough price history to measure ${period}` : undefined}
    >
      <div className="eyebrow text-text-muted">{period}</div>
      <div className="text-right sm:mt-2 sm:text-left">
        <div
          className={`num text-xl font-medium leading-none ${
            unavailable ? "text-text-muted" : dirClass(data.pct)
          }`}
        >
          {unavailable ? "—" : fmtPct(data.pct)}
        </div>
        <div
          className={`num mt-1.5 text-xs ${unavailable ? "text-text-muted" : dirClass(data.gbp)}`}
        >
          {unavailable ? "—" : fmtGBPSigned(data.gbp)}
        </div>
        {partial && (
          <div
            className="mt-1 font-mono text-xs text-text-muted"
            title={`Only ${data.covered} of ${data.total} holdings have price history covering ${period}.`}
          >
            {data.covered}/{data.total} holdings
          </div>
        )}
      </div>
    </div>
  );
}

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-sm border border-hairline bg-surface p-5">
      <div className="mb-3">
        <p className="eyebrow">{title}</p>
        {subtitle && <p className="mt-1 text-[13px] text-text-muted">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
