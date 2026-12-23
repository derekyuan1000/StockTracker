import { ACTIVE_DOT, DotGridPattern, DotLoader, endDot } from "@/components/Dots";
import {
  CHART_TICK,
  CHART_TOOLTIP_ITEM,
  CHART_TOOLTIP_LABEL,
  CHART_TOOLTIP_STYLE,
} from "@/lib/chart-theme";
import { useState, useCallback, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getPriceHistory } from "@/fns/holdings";
import type { OHLCBar } from "@/server/market/types";
import { fmtNum } from "@/lib/format";

type ChartRange = "1D" | "5D" | "1M" | "6M" | "YTD" | "1Y" | "5Y" | "All";

const CHART_RANGES: ChartRange[] = ["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "All"];
const RANGE_LABEL: Record<ChartRange, string> = {
  "1D": "1D",
  "5D": "5D",
  "1M": "1M",
  "6M": "6M",
  YTD: "YTD",
  "1Y": "1Y",
  "5Y": "5Y",
  All: "Max",
};

export interface StockChartProps {
  ticker: string;
  avgBuyP?: number;
  targetP?: number;
  currency?: string;
  analyst?: { targetLow: number; targetHigh: number };
  defaultRange?: ChartRange;
  height?: number;
}

function formatTick(ts: number, range: ChartRange): string {
  const d = new Date(ts);
  if (range === "1D") {
    return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }
  if (range === "5D") {
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit" });
  }
  if (range === "1M" || range === "6M") {
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  }
  return d.toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
}

function formatLabel(ts: number, range: ChartRange): string {
  const d = new Date(ts);
  if (range === "1D" || range === "5D") {
    return d.toLocaleString("en-GB");
  }
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function StockChart({
  ticker,
  avgBuyP,
  targetP,
  currency,
  analyst,
  defaultRange = "6M",
  height = 340,
}: StockChartProps) {
  const [range, setRange] = useState<ChartRange>(defaultRange);
  const [refLeft, setRefLeft] = useState<number | null>(null);
  const [refRight, setRefRight] = useState<number | null>(null);
  const [zoomDomain, setZoomDomain] = useState<[number, number] | null>(null);
  const isSelecting = useRef(false);

  const { data: rawHistory = [], isLoading } = useQuery({
    queryKey: ["price-history", ticker, range],
    queryFn: () => getPriceHistory({ data: { ticker, range } }),
    enabled: !!ticker,
  });

  const history: OHLCBar[] = zoomDomain
    ? rawHistory.filter((b) => b.ts >= zoomDomain[0] && b.ts <= zoomDomain[1])
    : rawHistory;

  const dp = currency === "GBp" ? 0 : 2;

  const numYMin = history.length ? Math.min(...history.map((b) => b.low)) * 0.999 : 0;
  const numYMax = history.length ? Math.max(...history.map((b) => b.high)) * 1.001 : 1;

  const handleMouseMove = useCallback((e: any) => {
    if (isSelecting.current && e?.activeLabel != null) {
      setRefRight(e.activeLabel as number);
    }
  }, []);

  const handleMouseDown = useCallback((e: any) => {
    if (e?.activeLabel != null) {
      isSelecting.current = true;
      setRefLeft(e.activeLabel as number);
      setRefRight(null);
    }
  }, []);

  const handleMouseUp = useCallback(() => {
    if (isSelecting.current && refLeft != null && refRight != null && refLeft !== refRight) {
      const l = Math.min(refLeft, refRight);
      const r = Math.max(refLeft, refRight);
      if (r > l) setZoomDomain([l, r]);
    }
    isSelecting.current = false;
    setRefLeft(null);
    setRefRight(null);
  }, [refLeft, refRight]);

  const handleMouseLeave = useCallback(() => {
    if (isSelecting.current) {
      isSelecting.current = false;
      setRefLeft(null);
      setRefRight(null);
    }
  }, []);

  const showSelection = refLeft != null && refRight != null && refLeft !== refRight;

  return (
    <div className="select-none">
      {/* ── Toolbar ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-end gap-2 mb-3">
        <div className="flex flex-wrap gap-1 rounded-md border border-hairline bg-[var(--surface-elevated)] p-1">
          {CHART_RANGES.map((r) => (
            <button
              key={r}
              onClick={() => {
                setRange(r);
                setZoomDomain(null);
              }}
              className={`rounded num px-2.5 py-1 text-xs transition-colors ${
                range === r
                  ? "bg-canvas text-[var(--primary)]"
                  : "text-text-muted hover:text-text-body"
              }`}
            >
              {RANGE_LABEL[r]}
            </button>
          ))}
        </div>

        {zoomDomain && (
          <button
            onClick={() => setZoomDomain(null)}
            className="rounded px-2 py-1 text-xs border border-hairline text-[var(--primary)] hover:bg-canvas transition-colors"
          >
            ↺ Reset
          </button>
        )}
      </div>

      {/* ── Chart ──────────────────────────────────────────────────────────── */}
      <div style={{ height }} className="cursor-crosshair">
        {isLoading ? (
          <div className="flex items-center justify-center h-full text-sm text-text-muted">
            <DotLoader />
            <span className="sr-only">Loading chart</span>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={history}
              margin={{ top: 10, right: 8, left: 0, bottom: 0 }}
              onMouseMove={handleMouseMove}
              onMouseDown={handleMouseDown}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseLeave}
            >
              <defs>
                <DotGridPattern />
                <linearGradient id={`sg_${ticker}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--text-strong)" stopOpacity={0.08} />
                  <stop offset="100%" stopColor="var(--text-strong)" stopOpacity={0} />
                </linearGradient>
              </defs>

              <CartesianGrid stroke="none" fill="url(#dot-grid)" />
              <XAxis
                dataKey="ts"
                type="number"
                domain={["dataMin", "dataMax"]}
                scale="time"
                tickFormatter={(t) => formatTick(t, range)}
                tick={CHART_TICK}
                axisLine={{ stroke: "var(--hairline)" }}
                tickLine={false}
                minTickGap={48}
              />
              <YAxis
                domain={[numYMin, numYMax]}
                tick={CHART_TICK}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => fmtNum(v, dp)}
                width={56}
              />

              <Tooltip
                cursor={{ stroke: "var(--text-muted)", strokeWidth: 1, strokeDasharray: "3 3" }}
                contentStyle={CHART_TOOLTIP_STYLE}
                labelStyle={CHART_TOOLTIP_LABEL}
                itemStyle={CHART_TOOLTIP_ITEM}
                labelFormatter={(t) => formatLabel(t as number, range)}
                formatter={(v: number) => [fmtNum(v, dp), "Price"]}
              />

              <Area
                type="monotone"
                dataKey="close"
                stroke="var(--text-strong)"
                fill={`url(#sg_${ticker})`}
                strokeWidth={2}
                dot={endDot(history.length)}
                activeDot={ACTIVE_DOT}
                isAnimationActive={false}
              />

              {/* ── Overlays ───────────────────────────────────────────────── */}
              {analyst && analyst.targetLow > 0 && analyst.targetHigh > 0 && (
                <ReferenceArea
                  y1={analyst.targetLow}
                  y2={analyst.targetHigh}
                  fill="#7fa3b5"
                  fillOpacity={0.08}
                  stroke="#7fa3b5"
                  strokeOpacity={0.25}
                  strokeDasharray="3 3"
                />
              )}
              {avgBuyP != null && avgBuyP > 0 && (
                <ReferenceLine
                  y={avgBuyP}
                  stroke="#c98f5a"
                  strokeDasharray="4 4"
                  label={{
                    value: `Buy ${avgBuyP.toFixed(dp)}`,
                    fill: "var(--text-muted)",
                    fontSize: 12,
                    position: "insideTopRight",
                  }}
                />
              )}
              {targetP != null && targetP > 0 && (
                <ReferenceLine
                  y={targetP}
                  stroke="#7fa3b5"
                  strokeDasharray="4 4"
                  label={{
                    value: `Target ${targetP.toFixed(dp)}`,
                    fill: "var(--text-muted)",
                    fontSize: 12,
                    position: "insideBottomRight",
                  }}
                />
              )}

              {/* ── Zoom selection ──────────────────────────────────────────── */}
              {showSelection && (
                <ReferenceArea
                  x1={Math.min(refLeft!, refRight!)}
                  x2={Math.max(refLeft!, refRight!)}
                  fill="var(--text-muted)"
                  fillOpacity={0.12}
                  stroke="var(--text-muted)"
                  strokeOpacity={0.4}
                  strokeWidth={1}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
