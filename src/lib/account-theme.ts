import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { type Theme, useTheme } from "@/components/ThemeProvider";
import { getSettings, updateSettings, type UserSettings } from "@/fns/settings";
import { useSession } from "@/lib/auth-client";

/** Changes the theme here and, when signed in, on the account so other devices follow. */
export function useChooseTheme() {
  const qc = useQueryClient();
  const { setTheme } = useTheme();
  const { data: session } = useSession();
  return (theme: Theme) => {
    setTheme(theme);
    if (!session?.user) return;
    // An answer already on its way would still have the old theme in it.
    void qc.cancelQueries({ queryKey: ["settings"] });
    qc.setQueryData<UserSettings>(["settings"], (s) => s && { ...s, theme, themeChosen: true });
    void updateSettings({ data: { theme } })
      .then(() => {
        if (!qc.getQueryData(["settings"])) return qc.invalidateQueries({ queryKey: ["settings"] });
      })
      .catch(() => {});
  };
}

/** Brings this device in line with the theme picked on another one. */
export function useAccountTheme() {
  const { setTheme } = useTheme();
  const { data: session } = useSession();
  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => getSettings(),
    enabled: !!session?.user,
  });
  const chosen = settings?.themeChosen ? settings.theme : null;
  // Settings can arrive before the session does, and without a session nothing gets saved.
  const unset = !!session?.user && settings?.themeChosen === false;

  useEffect(() => {
    if (chosen) setTheme(chosen);
    // Only the account's own choice should trigger this, not a change made here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen]);

  const choose = useChooseTheme();
  useEffect(() => {
    // Picked on this device before accounts kept it.
    const here = localStorage.getItem("st-theme");
    if (unset && (here === "dark" || here === "light" || here === "system")) choose(here);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unset]);
}
