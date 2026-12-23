import { Button } from "@/components/ui/button";

/** For when something couldn't be fetched, which isn't the same as there being nothing. */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="py-20 text-center">
      <h2 className="text-base font-medium text-text-strong">This didn&rsquo;t load</h2>
      <p className="mt-1 text-sm text-text-muted">
        We couldn&rsquo;t reach the server. Nothing of yours has changed.
      </p>
      <Button variant="ghost-line" className="mt-6" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
