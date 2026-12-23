/** Says which holdings are missing from the totals, so a gap in prices doesn't pass for a loss. */
export function UnpricedNote({ rows }: { rows: { ticker: string; name: string }[] }) {
  if (!rows.length) return null;
  return (
    <p className="mt-3 text-[13px] leading-relaxed text-text-muted">
      No price right now for {rows.map((r) => r.name).join(", ")}. The totals leave{" "}
      {rows.length === 1 ? "it" : "them"} out.
    </p>
  );
}
