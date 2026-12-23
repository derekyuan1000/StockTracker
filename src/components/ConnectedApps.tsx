import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { disconnectApp, getConnections } from "@/fns/connections";
import { fmtDate } from "@/lib/format";

const ADDRESS = "https://stocktracker.derekyuan.co.uk/mcp";

/** The address to give an AI app, and the apps that can already read the portfolio. */
export function ConnectedApps() {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const { data: apps = [], isError } = useQuery({
    queryKey: ["connections"],
    queryFn: () => getConnections(),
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
        Ask Claude about your portfolio. It can look, but it can&rsquo;t change anything.
      </p>

      <p className="mt-5 text-sm text-text-body">
        In Claude, add a custom connector with this address, then sign in here when it asks.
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
                  <p className="text-[13px] text-text-muted">Connected {fmtDate(app.since)}</p>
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
    </div>
  );
}
