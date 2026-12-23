import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConnectedApps } from "@/components/ConnectedApps";
import { useSession } from "@/lib/auth-client";
import { AppShell } from "@/components/AppShell";
import { useTheme } from "@/components/ThemeProvider";
import { useChooseTheme } from "@/lib/account-theme";
import { getSettings, updateSettings, type UserSettings } from "@/fns/settings";
import type { Theme } from "@/components/ThemeProvider";

export const Route = createFileRoute("/settings")({
  head: () => ({ meta: [{ title: "Settings — StockTracker" }] }),
  component: SettingsPage,
});

function useLocalSetting<T>(key: string, defaultValue: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored !== null ? (JSON.parse(stored) as T) : defaultValue;
    } catch {
      return defaultValue;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {}
  };
  return [value, set];
}

function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? "bg-[var(--brand-periwinkle)]"
          : "bg-[color-mix(in_srgb,var(--text-muted)_45%,transparent)]"
      }`}
    >
      <span
        className={`inline-block size-5 rounded-full transition-transform ${
          checked ? "translate-x-5 bg-[var(--on-primary)]" : "translate-x-0.5 bg-white"
        }`}
      />
    </button>
  );
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-hairline bg-[var(--surface-card)] p-6">
      <div className="mb-4">
        <h2 className="text-base font-semibold text-text-strong">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-text-muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}

function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-hairline py-3 last:border-0 last:pb-0 first:pt-0">
      <div className="min-w-0">
        <p className="text-sm font-medium text-text-body">{label}</p>
        {description && <p className="mt-0.5 text-xs text-text-muted">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const THEMES: { value: Theme; label: string; description: string }[] = [
  { value: "dark", label: "Dark", description: "White on black" },
  { value: "light", label: "Light", description: "Black on white" },
  { value: "system", label: "System", description: "Matches your device" },
];

const TICKER_SPEEDS = [
  { value: 40, label: "Slow" },
  { value: 25, label: "Normal" },
  { value: 12, label: "Fast" },
];

const DEFAULT_RANGES = ["1D", "5D", "15D", "1M", "6M", "YTD", "1Y", "All"] as const;

function SettingsPage() {
  const qc = useQueryClient();
  const { theme } = useTheme();
  const chooseTheme = useChooseTheme();
  const { data: session } = useSession();

  const [compactMode, setCompactMode] = useLocalSetting("st-compact", false);
  const [tickerSpeed, setTickerSpeed] = useLocalSetting("st-ticker-speed", 25);
  const [defaultRange, setDefaultRange] = useLocalSetting("st-default-range", "1Y");

  useEffect(() => {
    if (compactMode) document.documentElement.classList.add("compact");
    else document.documentElement.classList.remove("compact");
  }, [compactMode]);

  useEffect(() => {
    document.documentElement.style.setProperty("--ticker-speed", `${tickerSpeed}s`);
  }, [tickerSpeed]);

  const { data: settings, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => getSettings(),
  });

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: (data: Partial<UserSettings>) => updateSettings({ data }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success("Settings saved");
    },
    onError: () => toast.error("Failed to save settings"),
  });

  if (isLoading || !settings) {
    return (
      <AppShell>
        <div className="max-w-4xl space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-lg bg-[var(--surface-elevated)]" />
          ))}
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="max-w-4xl">
        <h1 className="mb-8 text-4xl font-medium tracking-[-0.02em] text-text-strong">Settings</h1>

        <div className="space-y-4">
          {/* Portfolio Visibility */}
          <SectionCard
            title="Portfolio visibility"
            description="Off means only you can see your portfolio."
          >
            <SettingRow
              label="Public portfolio"
              description="Anyone can see your name, what you hold, what it’s worth, and every trade with its amount. Your notes and cash stay private."
            >
              <Toggle
                label="Public portfolio"
                checked={settings.portfolioPublic}
                onChange={(v) => save({ portfolioPublic: v })}
                disabled={saving}
              />
            </SettingRow>
            {settings.portfolioPublic && session?.user && (
              <p className="pt-2 text-sm">
                <Link
                  to="/profiles/$userId"
                  params={{ userId: session.user.id }}
                  className="text-text-strong underline underline-offset-4"
                >
                  See your public page
                </Link>
              </p>
            )}
          </SectionCard>

          {/* Appearance */}
          <SectionCard title="Appearance" description="Choose how StockTracker looks for you.">
            <div className="mb-5 grid gap-2 sm:grid-cols-3">
              {THEMES.map((t) => (
                <button
                  key={t.value}
                  disabled={saving}
                  aria-pressed={theme === t.value}
                  onClick={() => {
                    chooseTheme(t.value);
                  }}
                  className={`rounded-md border px-4 py-3 text-left transition-colors ${
                    theme === t.value
                      ? "border-[var(--primary)] bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]"
                      : "border-hairline hover:border-[var(--primary)] hover:bg-[var(--surface-elevated)]"
                  }`}
                >
                  <p className="text-sm font-medium text-text-strong">{t.label}</p>
                  <p className="mt-0.5 text-xs text-text-muted">{t.description}</p>
                </button>
              ))}
            </div>
            <div className="border-t border-hairline pt-1">
              <SettingRow
                label="Compact layout"
                description="Shorter rows, so more fits on the screen"
              >
                <Toggle label="Compact layout" checked={compactMode} onChange={setCompactMode} />
              </SettingRow>
            </div>
          </SectionCard>

          {/* Dashboard */}
          <SectionCard title="Summary" description="The first page you see when you sign in.">
            <SettingRow
              label="Default chart period"
              description="What the chart shows when you open it"
            >
              <select
                aria-label="Default chart period"
                value={defaultRange}
                onChange={(e) => setDefaultRange(e.target.value)}
                className="num cursor-pointer rounded-md border border-hairline bg-[var(--surface-elevated)] px-3 py-1.5 text-sm text-text-body transition-colors hover:text-text-strong focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
              >
                {DEFAULT_RANGES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </SettingRow>
          </SectionCard>

          {/* Ticker tape */}
          <SectionCard title="Ticker tape" description="The prices that scroll across the top.">
            <SettingRow label="Scroll speed" description="How fast the price tape moves">
              <div className="flex gap-0.5 rounded-md border border-hairline bg-[var(--surface-elevated)] p-0.5">
                {TICKER_SPEEDS.map((s) => (
                  <button
                    key={s.value}
                    aria-pressed={tickerSpeed === s.value}
                    onClick={() => setTickerSpeed(s.value)}
                    className={`rounded px-3 py-1 font-mono text-xs transition-colors ${
                      tickerSpeed === s.value
                        ? "bg-[var(--primary)] text-[var(--on-primary)]"
                        : "text-text-muted hover:text-text-body"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </SettingRow>
          </SectionCard>

          <ConnectedApps />

          <SectionCard title="Your data">
            <SettingRow
              label="Download"
              description="Every purchase, sale, deposit and withdrawal, as a CSV file"
            >
              <Link
                to="/transactions"
                className="text-sm font-medium text-text-strong underline underline-offset-4"
              >
                Export from Transactions
              </Link>
            </SettingRow>
            <SettingRow
              label="Delete account"
              description="Email Derek from the address you signed up with. It’s done within 30 days."
            >
              <a
                href="mailto:contact@derekyuan.co.uk?subject=Delete%20my%20StockTracker%20account"
                className="text-sm font-medium text-text-strong underline underline-offset-4"
              >
                Ask for deletion
              </a>
            </SettingRow>
          </SectionCard>
        </div>
      </div>
    </AppShell>
  );
}
