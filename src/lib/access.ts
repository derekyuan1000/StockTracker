import { useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { authClient, useSession } from "@/lib/auth-client";

/** Pages a visitor can open without an account. Everything else needs sign-in. */
export const OPEN_PAGES = ["/", "/community", "/login", "/privacy", "/reset-password", "/terms"];

const never = () => () => {};

/** Says whether a page is off limits to the current visitor. Nothing is locked while the session loads. */
export function useLocked() {
  const { data: session, isPending } = useSession();
  // The server never knows the session here, so the first browser render has to match it.
  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const signedOut = hydrated && !isPending && !session?.user;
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
    try {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith("st-note-draft:")) sessionStorage.removeItem(key);
    } catch {
      // Storage can be turned off.
    }
    await navigate({ to: "/login" });
  };
}
