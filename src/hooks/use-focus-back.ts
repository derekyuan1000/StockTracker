import { useRef } from "react";

/** When a pop-up closes, put the keyboard back on whatever opened it. */
export function useFocusBack() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement as HTMLElement | null;
    },
    onCloseAutoFocus: (e: Event) => {
      const el = opener.current;
      if (!el || el === document.body) return;
      e.preventDefault();
      // The row that opened it may be gone, so fall back to the page itself.
      if (el.isConnected) el.focus();
      else document.querySelector<HTMLElement>("main")?.focus();
    },
  };
}
