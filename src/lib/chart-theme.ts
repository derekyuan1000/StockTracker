import type React from "react";

/** Muted colours for holdings and categories, in the order they are handed out. */
export const PALETTE = [
  "#34566b",
  "#7fa3b5",
  "#c98f5a",
  "#8b9a5e",
  "#a9727d",
  "#cdb380",
  "#5c6f7a",
  "#b7c4cb",
  "#6f7d4a",
  "#e0b48f",
  "#7b6a86",
  "#9fb0a1",
  "#4a4e57",
  "#d2a5a0",
  "#93825f",
];

// Names that mean the same thing share a colour.
const SECTOR_COLORS: Record<string, string> = {
  Fund: "#34566b",
  Funds: "#34566b",
  ETF: "#5c6f7a",
  MUTUALFUND: "#5c6f7a",
  Bond: "#cdb380",
  BOND: "#cdb380",
  Gilt: "#cdb380",
  Future: "#93825f",
  FUTURE: "#93825f",
  Technology: "#7fa3b5",
  Tech: "#7fa3b5",
  Industrial: "#c98f5a",
  Industrials: "#c98f5a",
  Consumer: "#8b9a5e",
  "Consumer Discretionary": "#8b9a5e",
  "Consumer Cyclical": "#8b9a5e",
  "Consumer Staples": "#6f7d4a",
  "Consumer Defensive": "#6f7d4a",
  Pharma: "#a9727d",
  Healthcare: "#a9727d",
  Banking: "#7b6a86",
  "Financial Services": "#7b6a86",
  Energy: "#e0b48f",
  Defence: "#4a4e57",
  Infrastructure: "#9fb0a1",
  Utilities: "#b7c4cb",
  "Real Estate": "#93825f",
  "Communication Services": "#d2a5a0",
  Materials: "#9fb0a1",
  "Basic Materials": "#9fb0a1",
  Other: "#a3a8b0",
};

export const getSectorColor = (name: string, index = 0) =>
  SECTOR_COLORS[name] ?? PALETTE[index % PALETTE.length];

export const CHART_TICK = {
  fill: "var(--text-muted)",
  fontSize: 12,
  fontFamily: "Hanken Grotesk",
};

export const CHART_TOOLTIP_STYLE: React.CSSProperties = {
  background: "var(--surface-card)",
  border: "1px solid var(--hairline)",
  borderRadius: 10,
  fontSize: 14,
  fontFamily: "Hanken Grotesk",
  boxShadow: "0 6px 20px rgb(0 0 0 / 0.08)",
};

export const CHART_TOOLTIP_LABEL: React.CSSProperties = {
  color: "var(--text-strong)",
  fontSize: 13,
};

export const CHART_TOOLTIP_ITEM: React.CSSProperties = {
  color: "var(--text-body)",
};
