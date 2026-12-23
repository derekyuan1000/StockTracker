import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { DotLoader, DotMark } from "@/components/Dots";
import { Button } from "@/components/ui/button";
import { getConnectingApp } from "@/fns/connections";
import { useSession } from "@/lib/auth-client";

export const Route = createFileRoute("/connect")({
  validateSearch: (s: Record<string, unknown>) => ({
    request: typeof s.request === "string" ? s.request : "",
  }),
  // Nobody should be able to hide this page under theirs and borrow the click.
  headers: () => ({
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
  }),
  head: () => ({ meta: [{ title: "Connect an app — StockTracker" }] }),
  component: ConnectPage,
});

const CHOICES = [
  {
    edit: false,
    title: "Only look",
    detail: "It can answer questions, but it can’t change anything.",
  },
  {
    edit: true,
    title: "Look and make changes",
    detail:
      "It can also record and fix trades, cash and notes. You can undo any of it in Settings. It can’t place real trades.",
  },
];

function hostOf(address: string | null) {
  try {
    const url = new URL(address ?? "");
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return "an app on this computer";
    return url.protocol === "https:" ? url.host : `an app (${url.protocol.replace(":", "")})`;
  } catch {
    return null;
  }
}

function ConnectPage() {
  const { request } = Route.useSearch();
  const params = new URLSearchParams(request);
  const clientId = params.get("client_id") ?? "";
  const host = hostOf(params.get("redirect_uri"));
  const { data: session } = useSession();
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
  const asksToEdit = scopes.includes("portfolio:write");
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState(false);

  const { data: app, isLoading } = useQuery({
    queryKey: ["connecting-app", clientId],
    queryFn: () => getConnectingApp({ data: { clientId } }),
    enabled: !!clientId,
    retry: false,
  });

  async function answer(accept: boolean) {
    setBusy(accept ? "yes" : "no");
    setError(false);
    try {
      const res = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          accept,
          oauth_query: request,
          ...(accept && asksToEdit && !canEdit
            ? { scope: scopes.filter((s) => s !== "portfolio:write").join(" ") }
            : {}),
        }),
      });
      const body = await res.json();
      const to = body?.url ?? body?.redirect_uri;
      if (!res.ok || !to) throw new Error();
      window.location.assign(to);
    } catch {
      setError(true);
      setBusy(null);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-[440px] rounded-sm border border-hairline bg-[var(--surface-card)] p-7 sm:p-9">
        <div className="mb-6 text-text-strong">
          <DotMark size={28} />
        </div>
        {isLoading ? (
          <DotLoader size={40} />
        ) : !app || !host ? (
          <>
            <h1 className="text-2xl font-medium tracking-[-0.02em] text-text-strong">
              This link doesn&rsquo;t work any more
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-text-body">
              Go back to the app and start connecting again.
            </p>
            <Button className="mt-7" asChild>
              <Link to="/">Go to StockTracker</Link>
            </Button>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-medium leading-tight tracking-[-0.02em] text-text-strong">
              Let {app.name ? `“${app.name}”` : "this app"} see your portfolio?
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-text-body">
              You&rsquo;ll be sent to{" "}
              <span className="break-all font-medium text-text-strong">{host}</span>. Only carry on
              if that&rsquo;s where you came from.
            </p>

            <p className="mt-6 text-[15px] text-text-body">
              It will see what you own, your trades, your cash, your notes and what it&rsquo;s all
              worth.
            </p>
            {asksToEdit && (
              <fieldset className="mt-5" disabled={!!busy}>
                <legend className="mb-2 text-[13px] font-medium text-text-body">
                  What can it do with them?
                </legend>
                <div className="space-y-2">
                  {CHOICES.map((c) => (
                    <label
                      key={String(c.edit)}
                      className={`flex cursor-pointer gap-3 rounded-sm border px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--primary)] ${
                        canEdit === c.edit
                          ? "border-[var(--primary)] bg-[var(--surface-elevated)]"
                          : "border-hairline hover:bg-[var(--surface-elevated)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="access"
                        className="sr-only"
                        checked={canEdit === c.edit}
                        onChange={() => setCanEdit(c.edit)}
                      />
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 size-2.5 shrink-0 rounded-full border-[1.5px] border-text-strong ${canEdit === c.edit ? "bg-text-strong" : ""}`}
                      />
                      <span>
                        <span className="block text-[15px] font-medium text-text-strong">
                          {c.title}
                        </span>
                        <span className="mt-0.5 block text-[13px] leading-relaxed text-text-muted">
                          {c.detail}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <p className="mt-5 text-[13px] leading-relaxed text-text-muted">
              What it reads goes to that company and follows their privacy policy, not ours. You can
              disconnect it in Settings.
            </p>

            {error && (
              <p role="alert" className="mt-4 text-[13px] text-[var(--down)]">
                That didn&rsquo;t work. Go back to the app and start again.
              </p>
            )}
            <div className="mt-7 flex gap-3">
              <Button className="flex-1" onClick={() => answer(true)} disabled={!!busy}>
                {busy === "yes" ? "Connecting…" : "Allow"}
              </Button>
              <Button
                className="flex-1"
                variant="ghost-line"
                onClick={() => answer(false)}
                disabled={!!busy}
              >
                Don&rsquo;t allow
              </Button>
            </div>
            {session?.user && (
              <p className="mt-5 text-center text-[13px] text-text-muted">
                Signed in as {session.user.email}
              </p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
