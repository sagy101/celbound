import Cinema from "../features/cinema/Cinema";
import { createServerOnlyFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { cinemaEnabled, cinemaRequestURL } from "../lib/cinema-enabled";
import { useRouter } from "@tanstack/react-router";
import {
  resolveSeries,
  readTarget,
  reportDirectory,
  whereToWatchSeason,
} from "../features/streaming/commands";
import { ViewingContext } from "../features/settings/viewing";
import { SettingsSheet } from "../features/settings/SettingsSheet";
import { useViewingPreferences } from "../features/settings/use-viewing-preferences";
import { AddFeedback } from "../features/search/add-feedback";
import { useState, type ReactNode, type LinkHTMLAttributes } from "react";
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
  useRouterState,
} from "@tanstack/react-router";

import { mastheadFonts } from "../ui/fonts";
import { getAppVersion } from "../lib/version";
import { useChapterResume } from "../features/shortcuts/use-chapter-resume";
import { Navigation } from "../features/shortcuts/Navigation";
import { WatchFeedback } from "../features/show/components/watch-feedback";
import { EntryMemory } from "../ui/entry-memory";
import { Shell } from "../ui/shell";
import stylesheet from "../ui/tokens.css?url";

declare module "@tanstack/react-router" {
  interface HistoryState {
    viewingSettings?: string;
  }
}
export const Route = createRootRoute({
  loader: () => ({ date: new Date().toISOString().slice(0, 10) }),
  head: () => ({
    links: [
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", type: "image/svg+xml", href: "/celbound.svg" },
      { rel: "apple-touch-icon", href: "/celbound-192.png" },
      { rel: "stylesheet", href: stylesheet },
      ...mastheadFonts.map((href): LinkHTMLAttributes<HTMLLinkElement> => ({
        rel: "preload",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
        href,
      })),
    ],
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Celbound" },
    ],
  }),
  component: RootComponent,
});

const cinemaForRequest = createServerOnlyFn(() =>
  cinemaEnabled() ? cinemaRequestURL(getRequest())?.origin : undefined,
);

const usesRemoteAccount = createServerOnlyFn(() =>
  Boolean(process.env.CELBOUND_CINEMA_ORIGIN && process.env.REAL_DEBRID_API_TOKEN),
);

function RootComponent() {
  // Keep the document's release label even if the server upgrades between visits.
  const [appVersion] = useState(() =>
    import.meta.env.SSR ? getAppVersion() : document.documentElement.dataset.appVersion,
  );
  const [cinemaOrigin] = useState(() =>
    import.meta.env.SSR ? cinemaForRequest() : document.documentElement.dataset.cinema,
  );
  // A proxy can rewrite Host to loopback and strip every forwarding header.
  const cinema = !import.meta.env.SSR && cinemaOrigin === window.location.origin;
  const [remote] = useState(() =>
    import.meta.env.SSR
      ? Boolean(cinemaOrigin && usesRemoteAccount())
      : document.documentElement.dataset.cinemaRemote === "1",
  );
  const path = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const router = useRouter();
  const standalone = path === "/settings";
  const [directory, setDirectoryOpen] = useState(false);
  const opened = useRouterState({
    select: ({ location }) => typeof location.state.viewingSettings === "string",
  });
  const viewingActive = path !== "/login" && (directory || standalone || opened);
  const account = useViewingPreferences(viewingActive);
  function openSettings() {
    if (opened || standalone) return;
    // One history entry above the chapter. Preserve the story hash and mounted sheet.
    void router.navigate({
      href: router.history.location.href,
      state: { viewingSettings: entry },
      resetScroll: false,
      hashScrollIntoView: false,
    });
  }
  const { notice, date } = useChapterResume(Route.useLoaderData().date);
  const viewing = {
    issueDate: date,
    readTarget,
    reportDirectory,
    loadSeason: whereToWatchSeason,
    resolveSeries,
    country: account.preferences.country ?? account.deviceCountry,
    services: account.preferences.services,
    setDirectoryOpen,
    loading:
      !viewingActive ||
      account.status === "pending" ||
      (account.preferences.country === null && account.devicePending),
    error: account.status === "error" || account.status === "stale",
    openSettings,
  };
  const entry = useRouterState({
    select: (state) =>
      state.location.state.viewingSettings ??
      state.location.state.__TSR_key ??
      state.location.pathname,
  });
  const visit = useRouterState({
    select: ({ location }) => {
      const state = location.state;
      if (
        location.hash === "content" &&
        "contentVisit" in state &&
        typeof state.contentVisit === "string"
      )
        return state.contentVisit;
      return undefined;
    },
  });
  return (
    <RootDocument remote={remote} appVersion={appVersion} cinemaOrigin={cinemaOrigin}>
      <ViewingContext value={viewing}>
        <Cinema remote={remote} enabled={cinema && path !== "/login"}>
          <Shell
            {...(standalone ? {} : { openSettings })}
            path={path}
            date={date}
            shortcuts={<Navigation notice={notice} />}
          >
            <WatchFeedback chapter={path}>
              <EntryMemory entry={visit ?? entry}>
                <AddFeedback entry={entry}>
                  <Outlet />
                </AddFeedback>
              </EntryMemory>
            </WatchFeedback>
            {path !== "/login" && (standalone || opened) && (
              <SettingsSheet account={account} standalone={standalone} appVersion={appVersion} />
            )}
          </Shell>
        </Cinema>
      </ViewingContext>
    </RootDocument>
  );
}

function RootDocument({
  children,
  appVersion,
  cinemaOrigin,
  remote,
}: Readonly<{
  remote: boolean;
  cinemaOrigin: string | undefined;
  children: ReactNode;
  appVersion: string | undefined;
}>) {
  return (
    <html
      lang="en"
      data-cinema={cinemaOrigin}
      data-cinema-remote={remote ? "1" : undefined}
      data-app-version={appVersion}
    >
      <head>
        {cinemaOrigin && (
          <meta httpEquiv="Content-Security-Policy" content="media-src 'self' data:" />
        )}
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
