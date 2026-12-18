import { useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { useCinema } from "../cinema/context";
import { PlaybackSettings } from "./PlaybackSettings";
import { RecommendationPrivacy } from "./RecommendationPrivacy";
import { Settings } from "./Settings";
import type { useViewingPreferences } from "./use-viewing-preferences";
import { useRetryFocus } from "./use-retry-focus";
import "./sheet.css";

export function SettingsSheet({
  account,
  standalone,
  appVersion,
}: {
  account: ReturnType<typeof useViewingPreferences>;
  standalone: boolean;
  appVersion: string | undefined;
}) {
  const router = useRouter();
  const sheet = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const cinema = useCinema();
  const [playbackDirty, setPlaybackDirty] = useState(false);
  const [playbackSaving, setPlaybackSaving] = useState(false);
  const [viewingDirty, setDirty] = useState(false);
  const [viewingSaving, setSaving] = useState(false);
  const dirty = viewingDirty || playbackDirty;
  const saving = viewingSaving || playbackSaving;
  const { preferences, deviceCountry, save, locate, status, cancelLocation, retry } = account;
  const ready = status === "ready" || status === "stale";
  const canEdit = account.catalogConfigured || viewingDirty;
  const retryFocus = useRetryFocus(status === "pending" || status === "stale");
  useLayoutEffect(() => {
    const el = sheet.current;
    const prompt = confirm.current;
    el?.showModal();
    return () => {
      prompt?.close();
      el?.close();
    };
  }, []);
  useLayoutEffect(() => {
    if (!dirty && !saving) return;
    return router.history.block({
      blockerFn: () => {
        if (!saving) confirm.current?.showModal();
        return true;
      },
      enableBeforeUnload: true,
    });
  }, [dirty, saving, router]);
  function leave(discard = false) {
    if (saving) return;
    if (dirty && !discard) {
      confirm.current?.showModal();
      return;
    }
    if (standalone) void router.navigate({ to: "/", replace: true, ignoreBlocker: true });
    else router.history.back({ ignoreBlocker: true });
  }
  return (
    <dialog
      ref={sheet}
      className="settings-sheet"
      aria-labelledby="settings-heading"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <header>
        <button
          type="button"
          aria-label="Back"
          disabled={saving}
          onClick={() => {
            leave();
          }}
        >
          <Icon name="previous" />
        </button>
        <h2 id="settings-heading">Settings</h2>
        <Icon name="settings" />
      </header>
      <div className="settings-page">
        {cinema && (
          <PlaybackSettings
            cinema={cinema}
            onDirty={setPlaybackDirty}
            onSaving={setPlaybackSaving}
          />
        )}
        {status === "pending" && <p role="status">Opening settings…</p>}
        {status === "error" && (
          <>
            <p role="alert">Couldn’t load settings.</p>
            <Button ref={retryFocus} onClick={retry}>
              Retry
            </Button>
          </>
        )}
        {status === "stale" && (
          <>
            <p role="alert">Couldn’t refresh settings. Your edits are safe.</p>
            <Button ref={retryFocus} onClick={retry}>
              Retry
            </Button>
          </>
        )}
        {ready && !canEdit && (
          <div className="viewing-settings">
            <p>Set the TMDB read token to choose a viewing country and streaming services.</p>
            <RecommendationPrivacy />
          </div>
        )}
        {ready && canEdit && (
          <Settings
            preferences={preferences}
            deviceCountry={deviceCountry}
            devicePending={account.devicePending}
            onLocate={locate}
            cancelLocation={cancelLocation}
            onSave={save}
            onDirty={setDirty}
            onSaving={setSaving}
          />
        )}
        {appVersion && <p className="settings-version">Loaded version {appVersion}</p>}
      </div>
      <dialog
        ref={confirm}
        className="discard-settings"
        aria-labelledby="discard-title"
        onCancel={(e) => {
          e.stopPropagation();
        }}
      >
        <h3 id="discard-title">Discard your changes?</h3>
        <Button onClick={() => confirm.current?.close()}>Keep editing</Button>
        <Button
          onClick={() => {
            confirm.current?.close();
            leave(true);
          }}
        >
          Discard changes
        </Button>
      </dialog>
    </dialog>
  );
}
