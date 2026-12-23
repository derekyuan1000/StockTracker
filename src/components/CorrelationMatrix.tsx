type Props = {
  tickers: string[];
  labels?: string[];
  matrix: number[][];
};

function cellColor(v: number): string {
  if (v >= 0.8) return "bg-[#c98f5a]/80";
  if (v >= 0.5) return "bg-[#cdb380]/50";
  if (v >= 0.2) return "bg-[var(--surface-elevated)]";
  if (v >= -0.2) return "bg-[var(--canvas)]";
  return "bg-[#7fa3b5]/45";
}

export function CorrelationMatrix({ tickers, labels, matrix }: Props) {
  if (tickers.length === 0) return null;

  const display = (i: number) => labels?.[i] ?? tickers[i].replace(".L", "");

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th className="w-24 p-1" />
            {tickers.map((t, i) => (
              <th
                key={t}
                className="max-w-[60px] truncate p-1 text-center font-mono text-text-muted"
                title={display(i)}
              >
                {display(i).length > 8 ? display(i).slice(0, 7) + "…" : display(i)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => (
            <tr key={tickers[i]}>
              <td className="p-1 font-mono text-text-muted whitespace-nowrap" title={display(i)}>
                {display(i).length > 12 ? display(i).slice(0, 11) + "…" : display(i)}
              </td>
              {row.map((val, j) => (
                <td
                  key={j}
                  className={`size-9 p-1 text-center rounded-sm ${cellColor(val)}`}
                  title={`${display(i)} / ${display(j)}: ${val.toFixed(2)}`}
                >
                  <span
                    className={
                      val > 0.5 || val < -0.2 ? "font-semibold text-text-strong" : "text-text-body"
                    }
                  >
                    {val.toFixed(2)}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-center gap-4 text-[13px] text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-3 rounded-full bg-[#c98f5a]/80" /> High (≥0.8)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-3 rounded-full bg-[#cdb380]/50" /> Moderate
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-3 rounded-full bg-[#7fa3b5]/45" /> Negative
        </span>
      </div>
    </div>
  );
}
