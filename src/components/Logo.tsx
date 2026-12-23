import { DotMark } from "./Dots";
interface LogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
  /** Render the accent bar + wordmark in light ink for dark bands. */
  onDark?: boolean;
}

export function Logo({
  size = 20,
  showWordmark = true,
  className = "",
  onDark = false,
}: LogoProps) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <DotMark size={size} />

      {showWordmark && (
        <span
          className={`text-[17px] font-semibold tracking-tight ${
            onDark ? "text-[var(--on-dark)]" : "text-[var(--text-strong)]"
          }`}
        >
          StockTracker
        </span>
      )}
    </div>
  );
}
