import { UpdateProvider, UpdateBookmark } from "../features/updates/UpdateSettings";
import { useRouter } from "@tanstack/react-router";
import {
  resolveSeries,
  readTarget,
  reportDirectory,
  whereToWatchSeason,
} from "../features/streaming/commands";
import { useDirectoryActivity, ViewingContext } from "../features/settings/viewing";
import { ResearchNotice } from "../features/settings/ResearchNotice";
import { ShortcutReviewContext } from "../features/settings/shortcut-review";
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
    reviewShortcuts?: boolean;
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

function RootComponent() {
  // Keep the document's release label even if the server upgrades between visits.
  const [appVersion] = useState(() =>
    import.meta.env.SSR ? getAppVersion() : document.documentElement.dataset.appVersion,
  );
  const path = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const router = useRouter();
  const standalone = path === "/settings";
  const [directory, setDirectoryOpen] = useDirectoryActivity();
  const opened = useRouterState({
    select: ({ location }) => typeof location.state.viewingSettings === "string",
  });
  const viewingActive = path !== "/login" && (directory || standalone || opened);
  const account = useViewingPreferences(viewingActive);
  const reviewing = useRouterState({
    select: ({ location }) => location.state.reviewShortcuts === true,
  });
  function openSettings() {
    showSettings(false);
  }
  function showSettings(reviewShortcuts: boolean) {
    if (opened || standalone) return;
    // One history entry above the chapter. Preserve the story hash and mounted sheet.
    void router.navigate({
      href: router.history.location.href,
      state: { viewingSettings: entry, reviewShortcuts },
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
    shortcuts: account.preferences.shortcuts,
    autoLookup: account.preferences.autoLookup,
    shortcutRevision: account.preferences.revision,
    shortcutsLoading: account.shortcutsLoading,
    hasShortcuts: account.preferences.revision
      ? !!account.preferences.shortcuts?.length
      : undefined,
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
    <RootDocument appVersion={appVersion}>
      <ViewingContext value={viewing}>
        <UpdateProvider appVersion={appVersion} active={path !== "/login"}>
          <Shell
            settingsBadge={<UpdateBookmark />}
            {...(standalone ? {} : { openSettings })}
            path={path}
            date={date}
            shortcuts={<Navigation notice={notice} />}
          >
            {path !== "/login" && !standalone && !opened && (
              <ResearchNotice
                review={() => {
                  showSettings(true);
                }}
              />
            )}
            <WatchFeedback chapter={path}>
              <EntryMemory entry={visit ?? entry}>
                <AddFeedback entry={entry}>
                  <Outlet />
                </AddFeedback>
              </EntryMemory>
            </WatchFeedback>
            {path !== "/login" && (standalone || opened) && (
              <ShortcutReviewContext value={reviewing}>
                <SettingsSheet account={account} standalone={standalone} appVersion={appVersion} />
              </ShortcutReviewContext>
            )}
          </Shell>
        </UpdateProvider>
      </ViewingContext>
    </RootDocument>
  );
}

function RootDocument({
  children,
  appVersion,
}: Readonly<{ children: ReactNode; appVersion: string | undefined }>) {
  return (
    <html lang="en" data-app-version={appVersion}>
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
