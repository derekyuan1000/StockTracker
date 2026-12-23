import { useQuery } from "@tanstack/react-query";
import { getPublicTicker } from "@/fns/public";
import type { TickerItem } from "@/fns/public";

function TickerCell({ item, onDark }: { item: TickerItem; onDark: boolean }) {
  const up = item.changePct >= 0;
  const pct = `${up ? "+" : ""}${item.changePct.toFixed(2)}%`;
  return (
    <span className="inline-flex shrink-0 items-center">
      <span
        className={`font-mono text-xs font-medium ${
          onDark ? "text-[var(--on-dark)]" : "text-[var(--text-strong)]"
        }`}
      >
        {item.ticker}
      </span>
      <span
        className={`ml-2 font-mono text-xs tabular-nums ${
          onDark ? "text-white/70" : "text-[var(--text-body)]"
        }`}
      >
        {item.last.toFixed(item.last < 10 ? 4 : 2)}
      </span>
      <span
        className={`ml-2 font-mono text-xs tabular-nums ${up ? "text-[var(--up)]" : "text-[var(--down)]"}`}
      >
        {pct}
      </span>
      <span className={`mx-4 ${onDark ? "text-white/40" : "text-[var(--text-muted)] opacity-40"}`}>
        ·
      </span>
    </span>
  );
}

export function TickerTape({ onDark = false }: { onDark?: boolean }) {
  const { data: items = [], isLoading } = useQuery({
    queryKey: ["public-ticker"],
    queryFn: () => getPublicTicker(),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  return (
    <div
      aria-label="Market prices"
      role="group"
      // Always one line tall, so the page doesn't move when prices arrive.
      className={`h-[29px] w-full overflow-hidden py-1.5 ${
        onDark ? "border-b border-white/10" : "border-b border-hairline"
      }`}
    >
      {isLoading ? (
        <div className="flex items-center gap-6 px-4">
          {Array.from({ length: 7 }).map((_, i) => (
            <div
              key={i}
              className={`h-3 animate-pulse rounded ${onDark ? "bg-white/15" : "bg-[var(--surface-elevated)]"}`}
              style={{ width: `${56 + (i % 3) * 18}px` }}
            />
          ))}
        </div>
      ) : (
        <div
          className="ticker-strip flex w-max"
          style={{
            animation: "ticker-scroll var(--ticker-speed, 25s) linear infinite",
            willChange: "transform",
          }}
        >
          {[0, 1, 2].map((copy) => (
            <div key={copy} className="flex" aria-hidden={copy > 0}>
              {items.map((item) => (
                <TickerCell key={item.ticker} item={item} onDark={onDark} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
