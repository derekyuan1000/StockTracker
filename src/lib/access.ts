import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { authClient, useSession } from "@/lib/auth-client";

/** App pages a visitor can open without an account. Everything else needs sign-in. */
const OPEN_PAGES = ["/", "/community", "/login", "/privacy", "/terms"];

/** Says whether a page is off limits to the current visitor. Nothing is locked while the session loads. */
export function useLocked() {
  const { data: session, isPending } = useSession();
  const signedOut = !isPending && !session?.user;
  return {
    signedOut,
    isLocked: (to: string) => signedOut && !OPEN_PAGES.includes(to),
  };
}

/** Signs out and drops everything cached, so the last portfolio can't be reopened. */
export function useSignOut() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return async () => {
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: "/login" });
  };
}
