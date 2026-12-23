import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { saveNotes } from "@/fns/holdings";

const LIMIT = 5000;
export const DRAFTS = "st-note-draft:";

/** Why someone owns a share, and what would change their mind. */
export function HoldingNotes({
  ticker,
  thesis = "",
  bearCase = "",
}: {
  ticker: string;
  thesis?: string;
  bearCase?: string;
}) {
  const queryClient = useQueryClient();
  const [why, setWhy] = useState(thesis);
  const [risk, setRisk] = useState(bearCase);
  // Kept in this tab until they're saved, so leaving the page doesn't lose them.
  const draftKey = `${DRAFTS}${ticker}`;
  useEffect(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
      if (typeof draft?.why === "string") setWhy(draft.why);
      if (typeof draft?.risk === "string") setRisk(draft.risk);
    } catch {
      // Drafts are a convenience, so carry on without one.
    }
  }, [draftKey]);
  function keep(next: { why: string; risk: string }) {
    setWhy(next.why);
    setRisk(next.risk);
    try {
      if (next.why.trim() === thesis && next.risk.trim() === bearCase)
        sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      // As above.
    }
  }
  const changed = why.trim() !== thesis || risk.trim() !== bearCase;

  const save = useMutation({
    mutationFn: () => saveNotes({ data: { ticker, thesis: why.trim(), bearCase: risk.trim() } }),
    onSuccess: async () => {
      sessionStorage.removeItem(draftKey);
      await queryClient.invalidateQueries({ queryKey: ["portfolio"] });
      toast.success("Notes saved");
    },
    onError: () => toast.error("That didn't save. Please try again."),
  });

  return (
    <form
      className="rounded-sm border border-hairline bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !save.isPending) save.mutate();
      }}
    >
      <div className="mb-4 flex min-h-8 items-center justify-between gap-3">
        <h3 className="eyebrow">Notes</h3>
        {changed && (
          <Button type="submit" size="sm" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save notes"}
          </Button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Note label="Why I own it" value={why} onChange={(v) => keep({ why: v, risk })} />
        <Note label="What could go wrong" value={risk} onChange={(v) => keep({ why, risk: v })} />
      </div>
    </form>
  );
}

function Note({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-text-body">
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        maxLength={LIMIT}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="block max-h-80 min-h-20 w-full resize-y rounded-md border border-hairline bg-canvas px-3 py-2 text-base leading-relaxed text-text-strong [field-sizing:content] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--primary)] sm:text-sm"
      />
    </div>
  );
}
