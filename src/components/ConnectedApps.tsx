import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRefreshPortfolio } from "@/components/HoldingDialogs";
import { disconnectApp, getAppChanges, getConnections, undoAppChange } from "@/fns/connections";
import { fmtDate } from "@/lib/format";

const ADDRESS = "https://stocktracker.derekyuan.co.uk/mcp";

/** The address to give an AI app, and the apps that can already read the portfolio. */
export function ConnectedApps() {
  const queryClient = useQueryClient();
  const refreshPortfolio = useRefreshPortfolio();
  const [copied, setCopied] = useState(false);
  const { data: apps = [], isError } = useQuery({
    queryKey: ["connections"],
    queryFn: () => getConnections(),
  });
  const { data: changes = [] } = useQuery({
    queryKey: ["app-changes"],
    queryFn: () => getAppChanges(),
  });
  const undo = useMutation({
    mutationFn: (changeId: number) => undoAppChange({ data: { changeId } }),
    onSuccess: ({ problem }) => {
      if (problem) return void toast.error(problem);
      void queryClient.invalidateQueries({ queryKey: ["app-changes"] });
      refreshPortfolio();
      toast.success("Undone");
    },
    onError: () => toast.error("That didn't work. Please try again."),
  });
  const disconnect = useMutation({
    mutationFn: (clientId: string) => disconnectApp({ data: { clientId } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      toast.success("Disconnected");
    },
    onError: () => toast.error("That didn't work. Please try again."),
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(ADDRESS);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the address and copy it yourself.");
    }
  }

  return (
    <div className="rounded-lg border border-hairline bg-[var(--surface-card)] p-6">
      <h2 className="text-base font-semibold text-text-strong">AI apps</h2>
      <p className="mt-0.5 text-sm text-text-muted">
        Ask Claude about your portfolio, or have it record trades for you.
      </p>

      <p className="mt-5 text-sm text-text-body">
        In Claude, add a custom connector with this address, then sign in here when it asks. You
        choose whether it can make changes.
      </p>
      <div className="mt-3 flex items-center gap-2">
        <code className="min-w-0 flex-1 select-all break-all rounded-md border border-hairline bg-[var(--surface-elevated)] px-3 py-2 text-[13px] text-text-strong">
          {ADDRESS}
        </code>
        <Button size="sm" variant="ghost-line" className="h-9 shrink-0" onClick={copy}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>

      {isError ? (
        <p className="mt-5 text-[13px] text-text-muted">Your connected apps couldn&rsquo;t load.</p>
      ) : apps.length > 0 ? (
        <ul className="mt-5 border-t border-hairline">
          {apps.map((app) => (
            <li
              key={app.clientId}
              className="flex items-center justify-between gap-4 border-b border-hairline py-3 last:border-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-text-body">{app.name}</p>
                {app.since && (
                  <p className="text-[13px] text-text-muted">
                    {app.canEdit ? "Can make changes" : "Can only look"}, connected{" "}
                    {fmtDate(app.since)}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="ghost-line"
                aria-label={`Disconnect ${app.name}`}
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate(app.clientId)}
              >
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {changes.length > 0 && (
        <div className="mt-6 border-t border-hairline pt-5">
          <h3 className="text-sm font-medium text-text-strong">Changes made by apps</h3>
          <ul className="mt-2">
            {changes.map((c) => (
              <li
                key={c.changeId}
                className="flex items-center justify-between gap-4 border-b border-hairline py-3 last:border-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p
                    className={`text-sm ${c.undone ? "text-text-muted line-through" : "text-text-body"}`}
                  >
                    {c.what}
                  </p>
                  <p className="text-[13px] text-text-muted">
                    {c.app}, {fmtDate(c.when)}
                    {c.undone && ", undone"}
                  </p>
                </div>
                {c.canUndo && (
                  <Button
                    size="sm"
                    variant="ghost-line"
                    aria-label={`Undo: ${c.what}`}
                    disabled={undo.isPending}
                    onClick={() => undo.mutate(c.changeId)}
                  >
                    Undo
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
