import { CHART_TICK } from "@/lib/chart-theme";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useMemo, useState, useEffect } from "react";
import { Plus } from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { ScrollHint } from "@/components/ScrollHint";
import { UnpricedNote } from "@/components/UnpricedNote";
import { AppShell } from "@/components/AppShell";
import {
  AddHoldingDialog,
  RowActions,
  TradeDialog,
  type TradeTarget,
} from "@/components/HoldingDialogs";
import { RemoveHoldingDialog } from "@/components/PurchaseDialogs";
import { getPortfolio } from "@/fns/holdings";
import { compute, type Bucket } from "@stocktracker/shared";
import {
  dirClass,
  fmtGBP,
  fmtGBPSigned,
  fmtAxisGBP,
  fmtHeld,
  fmtPct,
  fmtPrice,
  fmtUnits,
} from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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

export const Route = createFileRoute("/holdings")({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData({
      queryKey: ["portfolio"],
      queryFn: () => getPortfolio(),
    }),
  head: () => ({
    meta: [
      { title: "Holdings — StockTracker" },
      {
        name: "description",
        content: "P&L detail per holding with waterfall and gain-vs-hold scatter.",
      },
    ],
  }),
  component: HoldingsPage,
});

function ScatterTooltip({ active, payload }: { active?: boolean; payload?: any[] }) {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  return (
    <div
      style={{
        background: "var(--surface-card)",
        border: "1px solid var(--hairline)",
        borderRadius: 8,
        fontSize: 12,
        fontFamily: "Hanken Grotesk",
        boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
        padding: "8px 12px",
        lineHeight: 1.6,
      }}
    >
      <p
        style={{ color: "var(--brand-periwinkle)", fontSize: 11, fontWeight: 600, marginBottom: 2 }}
      >
        {d.name}
      </p>
      <p style={{ color: "var(--text-muted)", fontSize: 10, marginBottom: 6 }}>{d.sector}</p>
      <p style={{ color: "var(--text-body)" }}>
        Gain:{" "}
        <span style={{ color: d.y >= 0 ? "var(--up)" : "var(--down)" }}>
          {d.y >= 0 ? "+" : ""}
          {d.y.toFixed(2)}%
        </span>
      </p>
      <p style={{ color: "var(--text-body)" }}>Held: {d.x}d</p>
      <p style={{ color: "var(--text-body)" }}>Value: {fmtGBP(d.z)}</p>
    </div>
  );
}

function HoldingsPage() {
  const { data: portfolio } = useQuery({
    queryKey: ["portfolio"],
    queryFn: () => getPortfolio(),
  });
  const [addOpen, setAddOpen] = useState(false);
  const [tradeTarget, setTradeTarget] = useState<TradeTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TradeTarget | null>(null);

  const holdings = portfolio?.holdings ?? [];
  const cashGBP = portfolio?.cashGBP ?? 0;
  const p = useMemo(() => compute(holdings, cashGBP), [holdings, cashGBP]);

  const groups: { bucket: Bucket; rows: typeof p.rows }[] = (["Fund", "Stock"] as Bucket[]).map(
    (b) => ({ bucket: b, rows: p.rows.filter((r) => r.bucket === b) }),
  );

  const waterfall = useMemo(
    () =>
      p.rows
        .filter((r) => r.priced)
        .sort((a, b) => b.unrealisedGL - a.unrealisedGL)
        .map((r) => ({ name: r.ticker.replace(".L", ""), gain: +r.unrealisedGL.toFixed(2) })),
    [p.rows],
  );
  const total = waterfall.reduce((s, r) => s + r.gain, 0);

  const scatter = useMemo(
    () =>
      p.rows
        .filter((r) => r.priced)
        .map((r) => ({
          ticker: r.ticker.replace(".L", ""),
          name: r.name,
          sector: r.bucket === "Fund" ? "Fund" : r.sector || "Other",
          x: r.holdPeriodDays,
          y: +r.unrealisedPct.toFixed(2),
          z: +r.marketValueGBP.toFixed(0),
        })),
    [p.rows],
  );

  return (
    <AppShell>
      {/* Page header */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-medium tracking-[-0.02em] text-text-strong">Holdings</h1>
          <p className="mt-2 text-[15px] text-text-muted">
            What you own, what it cost, and what it’s worth now.
          </p>
        </div>
        <Button onClick={() => setAddOpen(true)}>
          <Plus className="size-4" />
          Add holding
        </Button>
      </div>

      <Card>
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-6 py-4">
          <span className="eyebrow text-text-muted">
            {p.rows.length} holding{p.rows.length !== 1 ? "s" : ""}
          </span>
        </div>
        <ScrollHint>
          <Table className="min-w-[1040px] [&_td]:px-2.5 [&_th]:px-2.5">
            <TableHeader>
              <TableRow>
                <TableHead
                  className="sticky left-0 z-[2] bg-[var(--surface-elevated)] !pl-4 text-text-strong sm:!pl-6"
                  rowSpan={2}
                >
                  Name
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  Units
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  Avg buy
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  Cost (£)
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  Price
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  Value (£)
                </TableHead>
                <TableHead className="text-center border-l border-[var(--hairline)]" colSpan={2}>
                  Gain / loss
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  <span className="inline-flex items-center justify-end gap-1">
                    Target
                    <span
                      title="Analyst consensus mean price target from Yahoo Finance. Only populated for individual stocks with active broker coverage — funds and ETFs will show 0."
                      className="inline-flex cursor-help items-center justify-center rounded-full bg-[var(--surface-elevated)] text-[9px] text-text-muted w-3.5 h-3.5 leading-none border border-hairline hover:text-text-body transition-colors"
                    >
                      ?
                    </span>
                  </span>
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  <span className="inline-flex items-center justify-end gap-1">
                    Upside
                    <span
                      title="How far the current price sits below the analyst target: (target − price) ÷ price. Only meaningful for individual stocks with analyst coverage."
                      className="inline-flex cursor-help items-center justify-center rounded-full bg-[var(--surface-elevated)] text-[9px] text-text-muted w-3.5 h-3.5 leading-none border border-hairline hover:text-text-body transition-colors"
                    >
                      ?
                    </span>
                  </span>
                </TableHead>
                <TableHead className="whitespace-nowrap text-right" rowSpan={2}>
                  Held
                </TableHead>
                <TableHead
                  className="bg-[var(--surface-elevated)] !pr-6 text-right md:sticky md:right-0 md:z-[2]"
                  rowSpan={2}
                >
                  Actions
                </TableHead>
              </TableRow>
              <TableRow>
                <TableHead className="text-center border-l border-[var(--hairline)]">£</TableHead>
                <TableHead className="text-center">%</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={12} className="px-6 py-10 text-center text-text-muted">
                    No holdings yet. Press “Add holding” to put in your first one.
                  </TableCell>
                </TableRow>
              )}
              {groups.map((g) => {
                if (g.rows.length === 0) return null;
                const known = g.rows.filter((r) => r.priced);
                const subCost = known.reduce((s, r) => s + r.costGBP, 0);
                const subVal = g.rows.reduce((s, r) => s + r.marketValueGBP, 0);
                const subGain = subVal - subCost;
                const isFund = g.bucket === "Fund";
                const bucketText = isFund
                  ? "text-[var(--brand-periwinkle)]"
                  : "text-[var(--text-muted)]";
                return (
                  <Fragment key={g.bucket}>
                    <TableRow
                      className={
                        isFund
                          ? "bg-[var(--surface-elevated)] hover:bg-[var(--surface-elevated)]"
                          : "bg-[var(--surface-elevated)] hover:bg-[var(--surface-elevated)]"
                      }
                    >
                      <TableCell
                        colSpan={12}
                        className={`!px-4 py-2 sm:!px-6 font-mono text-[13px] font-semibold ${bucketText}`}
                      >
                        {isFund ? "Funds" : "Stocks"}
                      </TableCell>
                    </TableRow>
                    {g.rows.map((r) => (
                      <TableRow key={r.ticker}>
                        <TableCell className="sticky left-0 z-[1] w-[42%] max-w-[165px] bg-surface !pl-4 sm:w-auto sm:max-w-[220px] sm:!pl-6">
                          <Link
                            to="/fundamentals"
                            search={{ ticker: r.ticker }}
                            title={r.name}
                            className="block truncate font-medium leading-tight text-text-strong hover:underline"
                          >
                            {r.name}
                          </Link>
                          <div className="text-[13px] text-text-muted">{r.ticker}</div>
                          {r.priced && (
                            <div className="num mt-0.5 whitespace-nowrap text-[13px] text-text-body lg:hidden">
                              {fmtGBP(r.marketValueGBP)}{" "}
                              <span className={dirClass(r.unrealisedPct)}>
                                {fmtPct(r.unrealisedPct, 1)}
                              </span>
                            </div>
                          )}
                        </TableCell>
                        <TableNumericCell className="whitespace-nowrap text-text-body">
                          {fmtUnits(r.units)}
                        </TableNumericCell>
                        <TableNumericCell className="whitespace-nowrap text-text-body">
                          {fmtPrice(r.avgBuyP, r.currency)}
                        </TableNumericCell>
                        <TableNumericCell className="whitespace-nowrap text-text-body">
                          {fmtGBP(r.costGBP)}
                        </TableNumericCell>
                        <TableNumericCell className="whitespace-nowrap text-text-body">
                          {r.lastPrice > 0 ? fmtPrice(r.lastPrice, r.currency) : "—"}
                        </TableNumericCell>
                        <TableNumericCell className="whitespace-nowrap font-medium text-text-strong">
                          {r.priced ? fmtGBP(r.marketValueGBP) : "—"}
                        </TableNumericCell>
                        <TableNumericCell
                          className={`whitespace-nowrap border-l border-[var(--hairline)] ${dirClass(r.unrealisedGL)}`}
                        >
                          {r.priced ? fmtGBPSigned(r.unrealisedGL) : "—"}
                        </TableNumericCell>
                        <TableNumericCell
                          className={`whitespace-nowrap ${dirClass(r.unrealisedPct)}`}
                        >
                          {r.priced ? fmtPct(r.unrealisedPct) : "—"}
                        </TableNumericCell>
                        <TableNumericCell className="whitespace-nowrap text-text-body">
                          {r.targetP > 0
                            ? fmtPrice(r.targetP, r.currency, r.currency === "GBp" ? 0 : 2)
                            : "—"}
                        </TableNumericCell>
                        <TableNumericCell className={`whitespace-nowrap ${dirClass(r.upsidePct)}`}>
                          {r.targetP > 0 ? fmtPct(r.upsidePct, 1) : "—"}
                        </TableNumericCell>
                        <TableNumericCell className="whitespace-nowrap text-text-muted">
                          {fmtHeld(r.holdPeriodDays)}
                        </TableNumericCell>
                        <TableCell className="bg-surface !pr-4 md:sticky md:right-0 md:z-[1]">
                          <RowActions
                            holding={r}
                            onTrade={setTradeTarget}
                            onRemove={setDeleteTarget}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow
                      className={`text-text-muted-strong ${
                        isFund
                          ? "bg-transparent hover:bg-transparent"
                          : "bg-[var(--surface-elevated)]/60 hover:bg-[var(--surface-elevated)]/60"
                      }`}
                    >
                      <TableCell
                        className={`!pl-4 font-mono sm:!pl-6 text-[13px] font-semibold ${bucketText}`}
                      >
                        Subtotal
                      </TableCell>
                      <TableCell colSpan={2} />
                      <TableNumericCell className="whitespace-nowrap">
                        {fmtGBP(subCost)}
                      </TableNumericCell>
                      <TableCell />
                      <TableNumericCell className="whitespace-nowrap text-text-strong">
                        {fmtGBP(subVal)}
                      </TableNumericCell>
                      <TableNumericCell
                        className={`whitespace-nowrap border-l border-[var(--hairline)] ${dirClass(subGain)}`}
                      >
                        {fmtGBPSigned(subGain)}
                      </TableNumericCell>
                      <TableNumericCell className={`whitespace-nowrap ${dirClass(subGain)}`}>
                        {subCost > 0 ? fmtPct((subGain / subCost) * 100) : "—"}
                      </TableNumericCell>
                      <TableCell colSpan={4} />
                    </TableRow>
                  </Fragment>
                );
              })}
            </TableBody>
            {p.rows.length > 0 && (
              <TableFooter>
                <TableRow className="border-t-2 border-hairline">
                  <TableCell className="!pl-4 font-mono sm:!pl-6 text-xs font-semibold text-[var(--brand-periwinkle)]">
                    Total
                  </TableCell>
                  <TableCell colSpan={2} />
                  <TableNumericCell className="whitespace-nowrap font-medium">
                    {fmtGBP(p.cost)}
                  </TableNumericCell>
                  <TableCell />
                  <TableNumericCell className="whitespace-nowrap font-medium text-text-strong">
                    {fmtGBP(p.marketValue)}
                  </TableNumericCell>
                  <TableNumericCell
                    className={`whitespace-nowrap border-l border-[var(--hairline)] font-medium ${dirClass(p.unrealisedGL)}`}
                  >
                    {fmtGBPSigned(p.unrealisedGL)}
                  </TableNumericCell>
                  <TableNumericCell
                    className={`whitespace-nowrap font-medium ${dirClass(p.unrealisedPct)}`}
                  >
                    {fmtPct(p.unrealisedPct)}
                  </TableNumericCell>
                  <TableCell colSpan={4} />
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </ScrollHint>
      </Card>

      <UnpricedNote rows={p.unpriced} />

      {scatter.length > 0 && (
        <section className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-sm border border-hairline bg-surface p-5">
            <h3 className="text-sm font-medium text-text-strong">
              Contribution to unrealised gain
            </h3>
            <p className="text-[13px] text-text-muted">
              Each holding&apos;s £ contribution, sorted by impact.
            </p>
            <div className="mt-4 h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[...waterfall, { name: "TOTAL", gain: +total.toFixed(2) }]}
                  margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                >
                  <XAxis
                    dataKey="name"
                    tick={CHART_TICK}
                    axisLine={{ stroke: "var(--hairline)" }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={fmtAxisGBP}
                    tick={CHART_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--surface-card)",
                      border: "1px solid var(--hairline)",
                      borderRadius: 8,
                      fontSize: 12,
                      fontFamily: "Hanken Grotesk",
                      boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
                    }}
                    itemStyle={{ color: "var(--text-body)" }}
                    labelStyle={{ color: "var(--brand-periwinkle)", fontSize: 11 }}
                    formatter={(v: number) => [fmtGBPSigned(v), "Gain"]}
                    cursor={{ fill: "rgba(255,255,255,0.03)" }}
                  />
                  <ReferenceLine y={0} stroke="var(--hairline)" />
                  <Bar dataKey="gain">
                    {[...waterfall, { name: "TOTAL", gain: total }].map((d) => (
                      <Cell
                        key={d.name}
                        fill={
                          d.name === "TOTAL"
                            ? "var(--brand-periwinkle)"
                            : d.gain >= 0
                              ? "var(--up)"
                              : "var(--down)"
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-sm border border-hairline bg-surface p-5">
            <h3 className="text-sm font-medium text-text-strong">Gain % vs hold period</h3>
            <p className="text-[13px] text-text-muted">
              Dot size = position value. Do longer holds compound better?
            </p>
            <div className="mt-4 h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 10, right: 12, left: 0, bottom: 8 }}>
                  <XAxis
                    dataKey="x"
                    type="number"
                    name="Days"
                    tickFormatter={(v) => `${v}d`}
                    tick={CHART_TICK}
                    axisLine={{ stroke: "var(--hairline)" }}
                    tickLine={false}
                  />
                  <YAxis
                    dataKey="y"
                    type="number"
                    name="Gain %"
                    tickFormatter={(v) => `${v}%`}
                    tick={CHART_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <ZAxis dataKey="z" range={[80, 600]} />
                  <ReferenceLine y={0} stroke="var(--hairline)" />
                  <Tooltip
                    content={ScatterTooltip}
                    cursor={{ strokeDasharray: "3 3", stroke: "var(--brand-periwinkle)" }}
                  />
                  <Scatter data={scatter}>
                    {scatter.map((s) => (
                      <Cell key={s.ticker} fill={s.y >= 0 ? "var(--up)" : "var(--down)"} />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>
      )}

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
