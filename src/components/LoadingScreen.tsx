import { DotLoader } from "./Dots";

export function LoadingScreen({ label = "Loading your portfolio…" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-6 bg-canvas text-text-body"
    >
      <DotLoader size={56} />
      <span className="text-base text-text-muted">{label}</span>
    </div>
  );
}
