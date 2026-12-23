import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Command } from "cmdk";
import {
  BarChart3,
  BookOpen,
  CandlestickChart,
  Home,
  LogIn,
  LogOut,
  Moon,
  PieChart,
  Receipt,
  Sun,
  Users,
  Wallet,
} from "lucide-react";
import { getPortfolio } from "@/fns/holdings";
import { useLocked, useSignOut } from "@/lib/access";
import { useTheme } from "./ThemeProvider";

type NavItem = {
  label: string;
  to: string;
  icon: React.ReactNode;
  keywords?: string[];
};

const NAV_ITEMS: NavItem[] = [
  {
    label: "Summary",
    to: "/dashboard",
    icon: <Home className="size-4" />,
    keywords: ["dashboard", "home", "portfolio"],
  },
  {
    label: "Holdings",
    to: "/holdings",
    icon: <PieChart className="size-4" />,
    keywords: ["positions", "stocks", "funds", "buy", "sell", "add"],
  },
  {
    label: "Fundamentals",
    to: "/fundamentals",
    icon: <BookOpen className="size-4" />,
    keywords: ["research", "stock info"],
  },
  {
    label: "Technical",
    to: "/technical",
    icon: <CandlestickChart className="size-4" />,
    keywords: ["chart", "candles", "indicators"],
  },
  {
    label: "Transactions",
    to: "/transactions",
    icon: <Receipt className="size-4" />,
    keywords: ["trades", "history", "buys", "sells"],
  },
  {
    label: "Analysis",
    to: "/analysis",
    icon: <BarChart3 className="size-4" />,
    keywords: ["risk", "attribution", "income", "rebalance", "insights"],
  },
  {
    label: "Community",
    to: "/community",
    icon: <Users className="size-4" />,
    keywords: ["social", "picks"],
  },
  {
    label: "Cash",
    to: "/cash",
    icon: <Wallet className="size-4" />,
    keywords: ["deposits", "withdrawals", "balance"],
  },
];

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { resolvedTheme, setTheme } = useTheme();
  const { signedOut, isLocked } = useLocked();
  const endSession = useSignOut();
  const { data: portfolio } = useQuery({
    queryKey: ["portfolio"],
    queryFn: () => getPortfolio(),
    enabled: open && !signedOut,
    staleTime: 60_000,
  });
  const holdings = portfolio?.holdings ?? [];

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function go(to: string) {
    setOpen(false);
    navigate({ to });
  }

  async function signOut() {
    setOpen(false);
    await endSession();
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-start justify-center bg-black/40 pt-[15vh] backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <Command
        label="Command palette"
        className="w-full max-w-lg overflow-hidden rounded-lg border border-hairline bg-[var(--surface-card)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <Command.Input
          placeholder="Search pages and your holdings"
          className="w-full border-b border-hairline bg-transparent px-4 py-3.5 font-mono text-sm text-text-strong placeholder:text-text-muted focus:outline-none"
          autoFocus
        />
        <Command.List className="max-h-80 overflow-y-auto p-2">
          <Command.Empty className="py-6 text-center font-mono text-xs text-text-muted">
            No results
          </Command.Empty>

          <Command.Group
            heading={<span className="px-2 font-mono text-xs text-text-muted">Navigation</span>}
          >
            {NAV_ITEMS.filter((item) => !isLocked(item.to)).map((item) => (
              <Command.Item
                key={item.to}
                value={item.label}
                keywords={item.keywords}
                onSelect={() => go(item.to)}
                className="flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2.5 text-sm text-text-body transition-colors aria-selected:bg-[var(--brand-periwinkle)]/10 aria-selected:text-text-strong"
              >
                <span className="text-text-muted">{item.icon}</span>
                {item.label}
              </Command.Item>
            ))}
          </Command.Group>

          {!signedOut && holdings.length > 0 && (
            <Command.Group
              heading={<span className="px-2 text-xs text-text-muted">Your holdings</span>}
            >
              {holdings.map((h) => (
                <Command.Item
                  key={h.ticker}
                  value={h.ticker}
                  keywords={[h.name]}
                  onSelect={() => {
                    setOpen(false);
                    navigate({ to: "/fundamentals", search: { ticker: h.ticker } });
                  }}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-sm px-3 py-2.5 text-sm text-text-body aria-selected:bg-[var(--brand-periwinkle)]/10 aria-selected:text-text-strong"
                >
                  <span className="truncate">{h.name}</span>
                  <span className="text-[13px] text-text-muted">{h.ticker}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          <Command.Separator className="my-1 h-px bg-hairline" />

          <Command.Group
            heading={<span className="px-2 font-mono text-xs text-text-muted">Actions</span>}
          >
            <Command.Item
              value="toggle theme dark light mode"
              onSelect={() => {
                setTheme(resolvedTheme === "dark" ? "light" : "dark");
                setOpen(false);
              }}
              className="flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2.5 text-sm text-text-body transition-colors aria-selected:bg-[var(--brand-periwinkle)]/10 aria-selected:text-text-strong"
            >
              <span className="text-text-muted">
                {resolvedTheme === "dark" ? (
                  <Sun className="size-4" />
                ) : (
                  <Moon className="size-4" />
                )}
              </span>
              Toggle theme ({resolvedTheme === "dark" ? "switch to light" : "switch to dark"})
            </Command.Item>
            {signedOut ? (
              <Command.Item
                value="sign in log in sign up"
                onSelect={() => go("/login")}
                className="flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2.5 text-sm text-text-body transition-colors aria-selected:bg-[var(--brand-periwinkle)]/10 aria-selected:text-text-strong"
              >
                <LogIn className="size-4 text-text-muted" />
                Sign in
              </Command.Item>
            ) : (
              <Command.Item
                value="sign out log out"
                onSelect={signOut}
                className="flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2.5 text-sm text-[var(--down)] transition-colors aria-selected:bg-[var(--down)]/10"
              >
                <LogOut className="size-4" />
                Sign out
              </Command.Item>
            )}
          </Command.Group>
        </Command.List>
        <div className="border-t border-hairline px-4 py-2">
          <p className="font-mono text-xs text-text-muted">
            <kbd className="rounded border border-hairline px-1">↑↓</kbd> navigate ·{" "}
            <kbd className="rounded border border-hairline px-1">↵</kbd> select ·{" "}
            <kbd className="rounded border border-hairline px-1">Esc</kbd> close
          </p>
        </div>
      </Command>
    </div>
  );
}
