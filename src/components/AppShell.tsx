import { Link, useRouterState } from "@tanstack/react-router";
import {
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CandlestickChart,
  Home,
  Lock,
  LogIn,
  Menu,
  Moon,
  PieChart,
  Receipt,
  Search,
  Settings,
  Sun,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./ui/button";
import { useLocked, useSignOut } from "@/lib/access";
import { useAccountTheme, useChooseTheme } from "@/lib/account-theme";
import { useSession } from "@/lib/auth-client";
import { Logo } from "./Logo";
import { SiteFooter } from "./SiteFooter";
import { TickerTape } from "./TickerTape";
import { useTheme } from "./ThemeProvider";
import { CommandPalette, openCommandPalette } from "./CommandPalette";
import { londonIsOpen } from "@/lib/market-hours";

type NavItem = {
  to: string;
  label: string;
  icon: ReactNode;
};

const NAV_ITEMS: NavItem[] = [
  { to: "/dashboard", label: "Summary", icon: <Home className="size-4" /> },
  {
    to: "/holdings",
    label: "Holdings",
    icon: <PieChart className="size-4" />,
  },
  {
    to: "/fundamentals",
    label: "Fundamentals",
    icon: <BookOpen className="size-4" />,
  },
  { to: "/analysis", label: "Analysis", icon: <BarChart3 className="size-4" /> },
  { to: "/technical", label: "Technical", icon: <CandlestickChart className="size-4" /> },
  { to: "/transactions", label: "Transactions", icon: <Receipt className="size-4" /> },
  {
    to: "/community",
    label: "Community",
    icon: <Users className="size-4" />,
  },
  { to: "/cash", label: "Cash", icon: <Wallet className="size-4" /> },
];

const BOTTOM_PRIMARY = NAV_ITEMS.slice(0, 4);
const BOTTOM_MORE = NAV_ITEMS.slice(4);

function useScrolled(threshold = 60) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);
  return scrolled;
}

function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(false);
  // Read after the first render, which has to match what the server drew.
  useEffect(() => {
    try {
      setCollapsed(JSON.parse(localStorage.getItem("st-sidebar-collapsed") ?? "false") === true);
    } catch {
      // Ignore a value we can't read.
    }
  }, []);
  function toggle() {
    setCollapsed((v: boolean) => {
      const next = !v;
      localStorage.setItem("st-sidebar-collapsed", JSON.stringify(next));
      return next;
    });
  }
  return [collapsed, toggle] as const;
}

const LONDON_TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});

/**
 * Always renders the wall-clock time in London, regardless of the viewer's own timezone,
 * with the zone label switching automatically between BST and GMT across the DST boundary.
 */
function londonTimeParts(date: Date) {
  const parts = LONDON_TIME_FORMAT.formatToParts(date);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  const zone = (parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT").replace(
    "GMT+0",
    "GMT",
  );
  return { hh, mm, zone };
}

export function MarketStatus({ onDark }: { onDark: boolean }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!now) return null;
  const open = londonIsOpen(now);
  const { hh, mm, zone } = londonTimeParts(now);
  return (
    <div
      className={`flex items-center gap-4 text-[13px] ${onDark ? "text-white/55" : "text-text-muted"}`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`inline-block size-2 rounded-full ${open ? "bg-[var(--up)] dot-live" : onDark ? "bg-white/40" : "bg-text-muted"}`}
        />
        <span className="sr-only whitespace-nowrap md:not-sr-only">
          {open ? "London open" : "London closed"}
        </span>
      </div>
      <span className="num hidden whitespace-nowrap lg:inline">
        {hh}:{mm} {zone}
      </span>
    </div>
  );
}

export function ThemeToggle({ onDark }: { onDark: boolean }) {
  const { resolvedTheme } = useTheme();
  const chooseTheme = useChooseTheme();
  return (
    <button
      onClick={() => chooseTheme(resolvedTheme === "dark" ? "light" : "dark")}
      aria-label="Toggle theme"
      className={`grid size-8 place-items-center rounded-sm transition-colors ${
        onDark
          ? "text-white/60 hover:bg-white/10 hover:text-white"
          : "text-text-muted hover:bg-[var(--surface-elevated)] hover:text-text-body"
      }`}
    >
      {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

function UserMenu({ onDark }: { onDark: boolean }) {
  const { data: session, isPending } = useSession();
  const handleSignOut = useSignOut();
  const user = session?.user;

  // Nothing until we know, rather than offering a sign-in to someone who already has.
  if (isPending) return <span className="h-8 w-20" aria-hidden="true" />;
  if (!user)
    return (
      <Button asChild size="sm" variant="default">
        <Link to="/login">Sign In / Sign Up</Link>
      </Button>
    );

  return (
    <div className="flex items-center gap-3">
      {user.image ? (
        <img src={user.image} alt="" referrerPolicy="no-referrer" className="size-7 rounded-full" />
      ) : (
        <span className="grid size-7 place-items-center rounded-full bg-[var(--accent-mint)] text-[13px] font-semibold text-[var(--text-strong)]">
          {(user.name || user.email || "?").charAt(0).toUpperCase()}
        </span>
      )}
      <span className={`hidden text-sm sm:inline ${onDark ? "text-white/80" : "text-text-body"}`}>
        {user.name || user.email}
      </span>
      <button
        onClick={handleSignOut}
        className={`-my-2 whitespace-nowrap py-2.5 font-mono text-[13px] transition-colors ${
          onDark ? "text-white/55 hover:text-white" : "text-text-muted hover:text-text-body"
        }`}
      >
        Sign out
      </button>
    </div>
  );
}

/**
 * Height of the sticky header (masthead + ticker tape), measured rather than
 * hard-coded so the sidebar can pin directly beneath it even when the tape
 * wraps or its type metrics shift. Falls back to the historical 112px estimate
 * before the first measurement lands.
 */
function useStickyHeaderHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(112);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return [ref, height] as const;
}

function useLocalSettingsInit() {
  useEffect(() => {
    try {
      const speed = localStorage.getItem("st-ticker-speed");
      if (speed)
        document.documentElement.style.setProperty("--ticker-speed", `${JSON.parse(speed)}s`);
      const compact = localStorage.getItem("st-compact");
      if (compact && JSON.parse(compact)) document.documentElement.classList.add("compact");
    } catch {
      // Ignore malformed/unavailable localStorage values.
    }
  }, []);
}

function SidebarNav({ collapsed }: { collapsed: boolean }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { signedOut, isLocked } = useLocked();

  return (
    <nav className="flex flex-col gap-0.5 px-2 py-3">
      {NAV_ITEMS.map((item) => {
        const active =
          pathname === item.to || (item.to !== "/dashboard" && pathname.startsWith(item.to));
        if (isLocked(item.to))
          return (
            <span
              key={item.to}
              aria-disabled="true"
              title={`Sign in to use ${item.label}`}
              className="flex cursor-not-allowed items-center gap-3 px-2.5 py-2 text-text-muted opacity-50"
            >
              <span className="shrink-0">{item.icon}</span>
              {!collapsed && (
                <>
                  <span className="truncate text-[15px]">{item.label}</span>
                  <Lock className="ml-auto size-3.5 shrink-0" />
                </>
              )}
            </span>
          );
        return (
          <Link
            key={item.to}
            to={item.to}
            title={collapsed ? item.label : undefined}
            className={`flex items-center gap-3 rounded-md px-2.5 py-2 transition-colors ${
              active
                ? "text-text-strong font-semibold"
                : "text-text-muted hover:bg-[var(--surface-elevated)] hover:text-text-body"
            }`}
          >
            <span className={`shrink-0 ${active ? "text-[var(--brand-periwinkle)]" : ""}`}>
              {item.icon}
            </span>
            {!collapsed && <span className="truncate text-[15px]">{item.label}</span>}
            {active && !collapsed && (
              <motion.span
                layoutId="nav-dot"
                aria-hidden="true"
                transition={{ type: "spring", duration: 0.5, bounce: 0 }}
                className="ml-auto size-2.5 shrink-0 rounded-full bg-text-strong"
              />
            )}
          </Link>
        );
      })}
      {signedOut && !collapsed && (
        <p className="px-2.5 pt-3 text-sm text-text-muted">
          <Link
            to="/login"
            className="font-semibold text-text-strong underline underline-offset-4 hover:decoration-2"
          >
            Sign in
          </Link>{" "}
          to use the locked pages.
        </p>
      )}
    </nav>
  );
}

// What a visitor gets at the bottom of a phone screen: only pages that open.
const BOTTOM_SIGNED_OUT = [
  { to: "/", label: "Home", icon: <Home className="size-4" /> },
  { to: "/community", label: "Community", icon: <Users className="size-4" /> },
  { to: "/login", label: "Sign in", icon: <LogIn className="size-4" /> },
];

function MobileBottomNav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [moreOpen, setMoreOpen] = useState(false);
  const { signedOut } = useLocked();
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMoreOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  return (
    <>
      <nav className="fixed bottom-0 left-0 right-0 z-50 border-t border-hairline bg-[var(--canvas)] md:hidden">
        <div className="flex h-16 items-stretch">
          {(signedOut ? BOTTOM_SIGNED_OUT : BOTTOM_PRIMARY).map((item) => {
            const active =
              pathname === item.to ||
              (item.to !== "/" && item.to !== "/dashboard" && pathname.startsWith(item.to));
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex flex-1 flex-col items-center justify-center gap-1 font-mono text-xs transition-colors ${
                  active ? "text-[var(--brand-periwinkle)]" : "text-text-muted hover:text-text-body"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
          <button
            hidden={signedOut}
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            className="flex flex-1 [&[hidden]]:hidden flex-col items-center justify-center gap-1 font-mono text-xs text-text-muted hover:text-text-body"
          >
            <Menu className="size-4" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More pages"
          className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm md:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="absolute bottom-0 left-0 right-0 rounded-t-xl border-t border-hairline bg-[var(--canvas)] pb-8 pt-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between px-5">
              <p className="font-mono text-[13px] text-text-muted">More</p>
              <button
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="-m-2 grid size-11 place-items-center text-text-muted"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="space-y-1 px-3">
              {BOTTOM_MORE.map((item) => {
                const active =
                  pathname === item.to ||
                  (item.to !== "/dashboard" && pathname.startsWith(item.to));
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={`flex items-center gap-3 rounded-md px-3 py-3 font-mono text-[13px] ${
                      active
                        ? "bg-[var(--brand-periwinkle)]/10 text-[var(--brand-periwinkle)]"
                        : "text-text-body"
                    }`}
                  >
                    {item.icon}
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function AppShell({
  children,
  fullBleed = false,
}: {
  children: ReactNode;
  fullBleed?: boolean;
}) {
  useLocalSettingsInit();
  useAccountTheme();
  const { resolvedTheme } = useTheme();
  const scrolled = useScrolled(60);
  const { data: session } = useSession();
  const [collapsed, toggleCollapsed] = useSidebarCollapsed();
  const [headerRef, headerHeight] = useStickyHeaderHeight();

  const onDark = resolvedTheme === "dark";
  const headerClass = onDark
    ? "bg-[var(--canvas-dark)] text-[var(--on-dark)] border-b border-[var(--hairline)]"
    : `bg-[var(--canvas)] text-[var(--text-strong)] border-b border-hairline${scrolled ? " shadow-[0_1px_4px_rgba(0,0,0,0.06)]" : ""}`;

  const sidebarWidth = collapsed ? "w-[56px]" : "w-[220px]";

  return (
    <div className="min-h-screen bg-canvas text-text-body">
      <div
        ref={headerRef}
        className={`sticky top-0 z-50 transition-all duration-150 ${headerClass}`}
      >
        <header>
          <div className="flex h-14 items-center justify-between px-4 md:px-6">
            <Link to={session?.user ? "/dashboard" : "/"}>
              <Logo size={20} showWordmark onDark={onDark} />
            </Link>
            <div className="flex items-center gap-2">
              <MarketStatus onDark={onDark} />
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="Search pages and holdings"
                title="Search (Ctrl K)"
                className={`grid size-8 place-items-center rounded-sm transition-colors ${
                  onDark
                    ? "text-white/60 hover:bg-white/10 hover:text-white"
                    : "text-text-muted hover:bg-[var(--surface-elevated)] hover:text-text-body"
                }`}
              >
                <Search className="size-4" />
              </button>
              <ThemeToggle onDark={onDark} />
              {session?.user && (
                <Link
                  to="/settings"
                  aria-label="Settings"
                  className={`grid size-8 place-items-center rounded-sm transition-colors ${
                    onDark
                      ? "text-white/60 hover:bg-white/10 hover:text-white"
                      : "text-text-muted hover:bg-[var(--surface-elevated)] hover:text-text-body"
                  }`}
                >
                  <Settings className="size-4" />
                </Link>
              )}
              <UserMenu onDark={onDark} />
            </div>
          </div>
          <TickerTape onDark={onDark} />
        </header>
      </div>

      <div className="flex" style={{ minHeight: `calc(100vh - ${headerHeight}px)` }}>
        {/* Desktop sidebar. Pinned under the header and bounded to the viewport
            so the nav — and the collapse toggle at its foot — stay reachable
            without scrolling to the bottom of a long page. */}
        <aside
          style={{ top: headerHeight, height: `calc(100vh - ${headerHeight}px)` }}
          className={`hidden md:sticky md:flex ${sidebarWidth} shrink-0 flex-col self-start border-r border-hairline bg-[var(--canvas)] transition-[width] duration-200`}
        >
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            <SidebarNav collapsed={collapsed} />
          </div>
          <div className="shrink-0 border-t border-hairline bg-[var(--canvas)] p-2">
            <button
              onClick={toggleCollapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              className={`flex w-full items-center gap-2 rounded-md border border-hairline bg-[var(--surface-elevated)] py-2 text-text-body transition-colors hover:border-[var(--brand-periwinkle)] hover:text-text-strong ${
                collapsed ? "justify-center px-0" : "px-2.5"
              }`}
            >
              {collapsed ? (
                <ChevronRight className="size-4 shrink-0" />
              ) : (
                <ChevronLeft className="size-4 shrink-0" />
              )}
              {!collapsed && <span className="truncate font-mono text-[13px]">Collapse</span>}
            </button>
          </div>
        </aside>

        {/* Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          {fullBleed ? (
            <main tabIndex={-1} className="outline-none flex-1 pb-16 md:pb-0">
              {children}
            </main>
          ) : (
            <main
              tabIndex={-1}
              className="outline-none flex-1 px-4 py-6 pb-20 md:px-8 md:py-8 md:pb-8 lg:px-12"
            >
              {children}
            </main>
          )}
          <SiteFooter />
        </div>
      </div>

      <MobileBottomNav />
      <CommandPalette />
    </div>
  );
}
