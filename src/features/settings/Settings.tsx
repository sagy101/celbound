import { useCallback, useId, useLayoutEffect, useState } from "react";
import type { Shortcut } from "../../lib/shortcut";
import { Button } from "../../ui/primitives/button";
import { ShortcutEditor } from "../shortcuts/ShortcutEditor";
import { listCountries } from "../streaming/commands";
import type { Preferences } from "./preferences";
import { RecommendationPrivacy } from "./RecommendationPrivacy";
import { ServicePicker } from "./ServicePicker";
import { countryName, useCatalog } from "./catalog";
import "./settings.css";

const noShortcuts: Shortcut[] = [];

interface SettingsProps {
  preferences: Preferences;
  onSave: (next: Preferences) => Promise<number | null>;
  onLocate: () => Promise<string>;
  cancelLocation: () => void;
  deviceCountry: string | null;
  catalogConfigured?: boolean;
  devicePending?: boolean;
  onDirty?: (dirty: boolean) => void;
  onSaving?: (saving: boolean) => void;
}

function DeviceLocation({
  deviceCountry,
  devicePending = false,
  onLocate,
  cancelLocation,
}: Pick<SettingsProps, "deviceCountry" | "devicePending" | "onLocate" | "cancelLocation">) {
  useLayoutEffect(() => cancelLocation, [cancelLocation]);
  const [status, setStatus] = useState<"idle" | "locating" | "failed">("idle");
  async function locate() {
    if (devicePending || status === "locating") return;
    setStatus("locating");
    try {
      await onLocate();
      setStatus("idle");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <>
      <p>
        With permission, Celbound estimates your country on this device, discards the coordinates
        and keeps the country for 24 hours.
      </p>
      <div className="device-country">
        <Button
          type="button"
          aria-disabled={devicePending || status === "locating"}
          onClick={() => {
            void locate();
          }}
        >
          {status === "locating"
            ? "Locating…"
            : deviceCountry
              ? "Refresh location"
              : "Use my location"}
        </Button>
        <strong role="status">
          {deviceCountry && status === "failed" && "Last known country · "}
          {deviceCountry && countryName(deviceCountry)}
        </strong>
      </div>
      {status === "failed" && (
        <p role="alert">Couldn’t update your location. Try again or choose a country above.</p>
      )}
    </>
  );
}

function CountryPicker({
  country,
  onChange,
}: {
  country: string | null;
  onChange: (country: string | null) => void;
}) {
  const { data, retry, retryFocus } = useCatalog(listCountries);
  const codes = new Set(data === false ? [] : data);
  if (country) codes.add(country);
  return (
    <>
      <label className="country-choice">
        Viewing country
        <select
          value={country ?? ""}
          onChange={(event) => {
            onChange(event.target.value || null);
          }}
        >
          <option value="">Automatic</option>
          {[...codes]
            .sort((a, b) => countryName(a).localeCompare(countryName(b)))
            .map((code) => (
              <option key={code} value={code}>
                {countryName(code)}
              </option>
            ))}
        </select>
      </label>
      {data === null && <p role="status">Loading countries…</p>}
      {(data === false || data?.length === 0) && (
        <>
          <p role="alert">The country list is unavailable.</p>
          <Button type="button" ref={retryFocus} onClick={retry}>
            Retry countries
          </Button>
        </>
      )}
    </>
  );
}

function sameRegion(a: Preferences, b: Preferences) {
  return (
    a.country === b.country &&
    a.services.length === b.services.length &&
    a.services.every((id) => b.services.includes(id))
  );
}

function sameShortcuts(a: Preferences["shortcuts"] = [], b: Preferences["shortcuts"] = []) {
  return (
    a.length === b.length &&
    a.every((item, index) => {
      const other = b[index];
      return (
        other?.id === item.id &&
        other.name === item.name &&
        other.origin === item.origin &&
        other.search === item.search &&
        other.mode === item.mode &&
        other.icon === item.icon
      );
    })
  );
}

export function Settings({
  preferences,
  catalogConfigured = true,
  onSave,
  onLocate,
  cancelLocation,
  deviceCountry,
  devicePending = false,
  onDirty,
  onSaving,
}: SettingsProps) {
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | { savedRevision: number } | "conflict" | "failed"
  >("idle");
  // A foreground refresh can publish a newer revision before the save reply.
  const status =
    typeof saveState === "object"
      ? saveState.savedRevision === preferences.revision
        ? "saved"
        : "conflict"
      : saveState;
  // An open insert is already editing this revision, even before Apply.
  const [editing, setEditing] = useState<Preferences | null>(null);
  const onEditing = useCallback(
    (active: boolean) => {
      setEditing((base) => (active ? (base ?? preferences) : null));
    },
    [preferences],
  );
  const values = draft ?? editing ?? preferences;
  const region = values.country ?? deviceCountry;
  const autoLookup = values.autoLookup !== false;
  const lookupHelp = useId();
  // A token change must not hide regional edits that Save would still submit.
  const showRegion = catalogConfigured || (draft !== null && !sameRegion(draft, preferences));
  const dirty = draft !== null || editing !== null;
  const saving = status === "saving";
  const canSave = dirty && !saving && !editing;
  useLayoutEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  function edit(changes: Partial<Omit<Preferences, "revision">>) {
    setSaveState("idle");
    const next = { ...values, ...changes };
    const unchanged =
      sameRegion(next, preferences) &&
      (next.autoLookup ?? true) === (preferences.autoLookup ?? true) &&
      sameShortcuts(next.shortcuts, preferences.shortcuts);
    setDraft(unchanged ? null : next);
  }

  async function save() {
    if (!canSave) return;
    setSaveState("saving");
    onSaving?.(true);
    try {
      const savedRevision = await onSave(values);
      setDraft(null);
      setSaveState(savedRevision === null ? "conflict" : { savedRevision });
    } catch {
      setSaveState("failed");
    } finally {
      onSaving?.(false);
    }
  }

  return (
    <div className="viewing-settings">
      {!showRegion && (
        <>
          <p>Set the TMDB read token to choose a viewing country and streaming services.</p>
          <RecommendationPrivacy />
        </>
      )}
      <ShortcutEditor
        key={values.revision}
        value={values.shortcuts ?? noShortcuts}
        disabled={saving}
        onEditing={onEditing}
        onChange={(shortcuts) => {
          edit({ shortcuts });
        }}
      />
      {(!!values.shortcuts?.length || !!preferences.shortcuts?.length) && (
        <div className="auto-lookup">
          <Button
            type="button"
            role="switch"
            aria-checked={autoLookup}
            aria-describedby={lookupHelp}
            disabled={saving}
            onClick={() => {
              edit({ autoLookup: !autoLookup });
            }}
          >
            Look up shortcuts automatically{" "}
            <strong aria-hidden="true">{autoLookup ? "On" : "Off"}</strong>
          </Button>
          <p id={lookupHelp}>
            When on, opening Where to watch shares the title and episode details with your saved
            sites.
          </p>
        </div>
      )}
      {showRegion && (
        <fieldset disabled={saving}>
          <CountryPicker
            country={values.country}
            onChange={(country) => {
              edit({ country });
            }}
          />
          {values.country ? (
            <p>
              Use {countryName(values.country)} on all devices. Choose Automatic to use each
              device’s location.
            </p>
          ) : (
            <DeviceLocation
              deviceCountry={deviceCountry}
              devicePending={devicePending}
              onLocate={onLocate}
              cancelLocation={cancelLocation}
            />
          )}
          <ServicePicker
            key={region}
            region={region}
            selected={values.services}
            onChange={(services) => {
              edit({ services });
            }}
          />
        </fieldset>
      )}
      <div className="settings-save">
        <Button
          type="button"
          aria-disabled={!canSave}
          onClick={() => {
            void save();
          }}
        >
          {saving ? "Saving…" : status === "failed" ? "Retry save" : "Save changes"}
        </Button>
        <p role="status">
          {editing
            ? "Finish or cancel the shortcut first."
            : status === "failed"
              ? "Couldn’t save. Your edits are still here."
              : status === "conflict"
                ? "Settings changed on another device. Review the latest choices and edit again."
                : status === "saved"
                  ? "Changes saved."
                  : dirty && !saving
                    ? "Unsaved changes"
                    : null}
        </p>
      </div>
      {showRegion && <RecommendationPrivacy />}
    </div>
  );
}
