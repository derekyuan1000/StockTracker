import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/** The StockTracker mark: three rising columns of dots. */
export function DotMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      {[0, 1, 2].flatMap((col) =>
        [0, 1, 2].map((row) => (
          <circle
            key={`${col}-${row}`}
            cx={4 + col * 8}
            cy={20 - row * 8}
            r={row <= col ? 3.1 : 1.5}
            fill={row <= col ? "currentColor" : "var(--dot)"}
          />
        )),
      )}
    </svg>
  );
}

/** Three columns of dots that fill in turn, for anything that is loading. */
export function DotLoader({ size = 44, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      className={cn("text-text-strong", className)}
    >
      {Array.from({ length: 16 }, (_, i) => {
        const col = i % 4;
        const row = Math.floor(i / 4);
        return (
          <circle
            key={i}
            className="dot-wave"
            style={{ animationDelay: `${(col + 3 - row) * 110}ms` }}
            cx={5 + col * 10}
            cy={5 + row * 10}
            r={3.4}
            fill="currentColor"
          />
        );
      })}
    </svg>
  );
}

// 3x5 dot font, one string per digit, read left to right and top to bottom.
const DIGITS: Record<string, string> = {
  "0": "111101101101111",
  "4": "101101111001001",
};

/** A short number spelled in dots. Used on the 404 page. */
export function DotNumber({ value, className }: { value: string; className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${value.length * 40 - 10} 50`}
      aria-hidden="true"
      className={cn("text-text-strong", className)}
    >
      {[...value].flatMap((digit, d) =>
        [...DIGITS[digit]].map((on, i) => (
          <circle
            key={`${d}-${i}`}
            cx={5 + d * 40 + (i % 3) * 10}
            cy={5 + Math.floor(i / 3) * 10}
            r={on === "1" ? 4 : 1.6}
            fill={on === "1" ? "currentColor" : "var(--dot)"}
          />
        )),
      )}
    </svg>
  );
}

/** A slow wave of pale dots, faded out behind whatever sits in the middle. */
export function DotTide({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const GAP = 44;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let visible = true;

    const draw = (time: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const scale = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = getComputedStyle(canvas).color;
      for (let y = GAP / 2; y < h; y += GAP) {
        for (let x = GAP / 2; x < w; x += GAP) {
          const wave = 0.5 + 0.5 * Math.sin(x * 0.006 + y * 0.009 - time * 0.0005);
          const fromMiddle = Math.hypot((x - w / 2) / (w * 0.42), (y - h / 2) / (h * 0.52));
          ctx.globalAlpha = Math.min(1, fromMiddle ** 3);
          ctx.beginPath();
          ctx.arc(x, y, 0.8 + wave * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    const loop = (time: number) => {
      draw(time);
      if (visible && !reduced.matches) frame = requestAnimationFrame(loop);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(loop);
    };

    const onScreen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) restart();
    });
    const resized = new ResizeObserver(restart);
    onScreen.observe(canvas);
    resized.observe(canvas);
    reduced.addEventListener("change", restart);
    return () => {
      cancelAnimationFrame(frame);
      onScreen.disconnect();
      resized.disconnect();
      reduced.removeEventListener("change", restart);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 size-full text-[var(--dot)]", className)}
    />
  );
}

// ─── Chart parts (Recharts) ──────────────────────────────────────────────────

/** Put inside a chart's <defs>, then fill the plot with url(#dot-grid). */
export function DotGridPattern() {
  return (
    <pattern id="dot-grid" width="28" height="28" patternUnits="userSpaceOnUse">
      <circle cx="14" cy="14" r="1.3" fill="var(--dot)" />
    </pattern>
  );
}

type PointProps = { cx?: number; cy?: number; index?: number; key?: string };

/** Marks only the latest point of a line with a dot. */
export const endDot = (length: number) =>
  function EndDot({ cx, cy, index }: PointProps) {
    return index === length - 1 && cx != null && cy != null ? (
      <circle key="latest" cx={cx} cy={cy} r={5.5} fill="var(--text-strong)" />
    ) : (
      <g key={index} />
    );
  };

export const ACTIVE_DOT = { r: 5.5, strokeWidth: 0, fill: "var(--text-strong)" };

type BarProps = { x?: number; y?: number; width?: number; height?: number; fill?: string };

/** A thin line with a dot at its end, in place of a solid horizontal bar. */
export function DotBar({ x = 0, y = 0, width = 0, height = 0, fill }: BarProps) {
  const cy = y + height / 2;
  return (
    <g>
      <line x1={x} x2={x + width} y1={cy} y2={cy} stroke={fill} strokeWidth={2} />
      <circle cx={x + width} cy={cy} r={5.5} fill={fill} />
    </g>
  );
}
