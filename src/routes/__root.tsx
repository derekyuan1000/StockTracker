import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  redirect,
  rootRouteId,
  type ErrorComponentProps,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { Suspense, useEffect, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { RouteProgress } from "@/components/RouteProgress";
import { DotNumber, DotTide } from "@/components/Dots";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { ThemeProvider, themeInitScript } from "@/components/ThemeProvider";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { OPEN_PAGES } from "@/lib/access";
import { getSession } from "@/fns/auth";
import { getSettings } from "@/fns/settings";

function NotFoundComponent() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-canvas px-6 text-text-body">
      <DotTide />
      <div className="relative max-w-lg text-center">
        <div className="mb-8 flex items-center justify-center">
          <Logo size={22} />
        </div>
        <DotNumber value="404" className="mx-auto h-28" />
        <h1 className="mt-8 text-4xl font-medium leading-[1.05] tracking-[-0.02em] text-text-strong md:text-5xl">
          Page not found
        </h1>
        <p className="mt-4 text-text-muted">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-8 flex justify-center">
          <Button variant="default" asChild>
            <Link to="/">Go home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  const signedOut = /unauthorized/i.test(error instanceof Error ? error.message : "");
  useEffect(() => {
    if (signedOut) {
      queryClient.removeQueries({ queryKey: ["session"] });
      void router.invalidate();
    }
  }, [signedOut, queryClient, router]);
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-canvas px-6 text-text-body">
      <DotTide />
      <div className="relative max-w-lg text-center">
        <div className="mb-8 flex items-center justify-center">
          <Logo size={22} />
        </div>

        <h1 className="mt-4 text-5xl font-medium leading-[1.05] tracking-[-0.02em] text-text-strong md:text-6xl">
          This page didn't load
        </h1>
        <p className="mt-4 text-text-muted">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button
            variant="default"
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            Try again
          </Button>
          <Button variant="ghost-line" asChild>
            <a href="/">Go home</a>
          </Button>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: async ({ location, context, matches }) => {
    const isPublic =
      OPEN_PAGES.includes(location.pathname) ||
      location.pathname.startsWith("/api") ||
      location.pathname.startsWith("/profiles/");

    // Cache session for 60s — avoids a server round-trip on every client navigation
    // while still catching expiry within a reasonable window.
    const session = await context.queryClient
      .fetchQuery({ queryKey: ["session"], queryFn: () => getSession(), staleTime: 60_000 })
      .catch((error) => {
        // One dropped connection shouldn't take the page away. Use the last answer we had.
        const last = context.queryClient.getQueryData<Awaited<ReturnType<typeof getSession>>>([
          "session",
        ]);
        if (last) return last;
        throw error;
      });

    if (!session) {
      // An address that doesn't exist should say so, not ask for a sign-in.
      const exists = matches.at(-1)?.routeId !== rootRouteId;
      if (!isPublic && exists) throw redirect({ to: "/login", search: { next: location.href } });
      return {};
    }

    // Onboarding gate: redirect new users to /welcome on first login.
    // Cache for 5 min — onboarded flag rarely changes after first login.
    if (!["/welcome", "/login", "/connect", "/reset-password"].includes(location.pathname)) {
      const settings = await context.queryClient.fetchQuery({
        queryKey: ["settings"],
        queryFn: () => getSettings(),
        staleTime: 5 * 60_000,
      });
      if (!settings.onboarded) throw redirect({ to: "/welcome" });
    }

    return { session };
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "StockTracker" },
      { name: "description", content: "Stock portfolio tracker." },
      { name: "theme-color", content: "#ffffff" },
    ],
    links: [
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700&display=swap",
      },
    ],
    scripts: [{ children: themeInitScript }],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouteProgress />
        {/*
          Suspense boundary required around Outlet: without it, SSR streaming hits a
          React retry pass (visible as `retryNode` in the react-dom-server stack) that
          re-renders part of the route tree without the context stack — any useQuery
          call caught in that retry throws "No QueryClient set" even though the
          provider above is very much mounted. TickerTape (rendered on every route)
          is what surfaces it, but the bug is structural, not specific to that
          component. An explicit boundary here gives the retry somewhere safe to land.
        */}
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
        <Toaster richColors position="bottom-right" />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
