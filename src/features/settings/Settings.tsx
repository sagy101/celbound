import { useEffect, useLayoutEffect, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { listCountries } from "../streaming/commands";
import type { Preferences } from "./preferences";
import { RecommendationPrivacy } from "./RecommendationPrivacy";
import { ServicePicker } from "./ServicePicker";
import { countryName, useCatalog } from "./catalog";
import "./settings.css";

interface SettingsProps {
  preferences: Preferences;
  onSave: (next: Preferences) => Promise<number | null>;
  onLocate: () => Promise<string>;
  cancelLocation: () => void;
  deviceCountry: string | null;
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

export function Settings({
  preferences,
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
  const values = draft ?? preferences;
  const region = values.country ?? deviceCountry;
  const dirty = draft !== null;
  const saving = status === "saving";
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  function edit(changes: Partial<Pick<Preferences, "country" | "services">>) {
    setSaveState("idle");
    const next = { ...values, ...changes };
    const unchanged =
      next.country === preferences.country &&
      next.services.length === preferences.services.length &&
      next.services.every((id) => preferences.services.includes(id));
    setDraft(unchanged ? null : next);
  }

  async function save() {
    if (!dirty || saving) return;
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
      <fieldset disabled={saving}>
        <CountryPicker
          country={values.country}
          onChange={(country) => {
            edit({ country });
          }}
        />
        {values.country ? (
          <p>
            Use {countryName(values.country)} on all devices. Choose Automatic to use each device’s
            location.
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
      <div className="settings-save">
        <Button
          type="button"
          aria-disabled={!dirty || saving}
          onClick={() => {
            void save();
          }}
        >
          {saving ? "Saving…" : status === "failed" ? "Retry save" : "Save changes"}
        </Button>
        <p role="status">
          {status === "failed"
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
      <RecommendationPrivacy />
    </div>
  );
}
