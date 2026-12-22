import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { invalidateDiscoverEditions } from "../discover/edition-cache";
import type { ResearchChange, ResearchStatus } from "../research/model";
import { usePrivacyRefresh, useSettingsRead } from "./catalog";
import { readResearchStatus, saveResearchChange } from "./commands";
import { ShortcutReviewContext } from "./shortcut-review";
import { ResearchConfirmation, shortcutNotice, tasteNotice, utc } from "./ResearchConfirmation";

// A confirmed write can outlive Settings. A lost reply can still mean the server committed it.
// Both privacy panels wait for settlement and then read the current server state.
let pending: Promise<ResearchStatus> | null = null;
export function usePrivacyRead<T extends object>(read: () => Promise<T>) {
  const load = useCallback(() => {
    if (!pending) return read();
    const refresh = () => read();
    return pending.then(refresh, refresh);
  }, [read]);
  return useSettingsRead(load);
}

function health(data: ResearchStatus) {
  if (!data.active) return data.expiresAt === null ? "Off" : "Paused";
  if (data.gaps) return "Incomplete";
  if (data.lastAt === null || data.since === null || data.lastAt < data.since)
    return "Waiting for first event";
  return "Collecting";
}

function ResearchSummary({ data }: { data: ResearchStatus }) {
  const review = data.since === null ? null : data.since + 28 * 86400000;
  return (
    <>
      {data.since !== null && (
        <p>
          Started {utc(data.since)}. Collection ends {utc(data.since + data.days * 86400000)}.
        </p>
      )}
      <dl>
        <dt>Saved events</dt>
        <dd>{data.count}</dd>
        <dt>Seasonal editions</dt>
        <dd>{data.editions}</dd>
        <dt>Gaps</dt>
        <dd>{data.gaps}</dd>
      </dl>
      {data.expiresAt !== null && (
        <>
          <p>Last saved event · {data.lastAt === null ? "None" : utc(data.lastAt)}</p>
          {data.active ? (
            <>
              <dl>
                <dt>Views with under 14 days of follow-up</dt>
                <dd>{data.viewsUnder14}</dd>
                <dt>Views with under 30 days of follow-up</dt>
                <dd>{data.viewsUnder30}</dd>
              </dl>
              <p>
                Both counts include repeat views in this period. They overlap. Expiry can cut
                follow-up short.
              </p>
            </>
          ) : (
            <p>Follow-up ended when collection stopped.</p>
          )}
          {review !== null && review < data.expiresAt ? (
            <p>
              <strong>Four-week review</strong> · {utc(review)}. First expiry ·{" "}
              {utc(data.expiresAt)}.
            </p>
          ) : (
            <p>
              <strong>Review before the first records expire</strong> on {utc(data.expiresAt)}.
            </p>
          )}
          {data.gaps > 0 && <p>Some events are missing. Gaps can’t be filled later.</p>}
          <p>
            Seasonal editions give an upper bound on eligible cases for any one period. The private
            projection checks eligibility and requires provider details and a period without gaps.
            Independent confirmation needs separate evidence.
          </p>
        </>
      )}
    </>
  );
}

function Choices({ saving }: { saving: boolean }) {
  const id = useId();
  return (
    <fieldset disabled={saving} className="research-choices">
      <legend>Optional signals</legend>
      <label>
        <input type="checkbox" name="archive" />
        Include archive picks
      </label>
      <label>
        <input type="checkbox" name="interactions" aria-describedby={id + "-media"} />
        Include navigation and media
      </label>
      <p id={id + "-media"}>
        Saves search selections and their rank, previews, trailers, streaming service matches and
        link types. Archive interactions also need archive picks.
      </p>
      <label>
        <input
          type="checkbox"
          name="providers"
          aria-describedby={id + "-providers " + id + "-taste"}
        />
        Include provider details
      </label>
      <p id={id + "-providers"}>
        Saves original titles, synopses, popularity, scores and vote counts when available. It can
        also save premiere dates, art styles, studio and writing credits. No extra requests. Archive
        details require both provider details and archive picks.
      </p>
      <p id={id + "-taste"}>{tasteNotice}</p>
      <label>
        <input type="checkbox" name="shortcutDiagnostics" aria-describedby={id + "-shortcuts"} />
        Include shortcut diagnostics
      </label>
      <p id={id + "-shortcuts"}>{shortcutNotice}</p>
      <fieldset>
        <legend>Collect and keep for up to</legend>
        <label>
          <input type="radio" name="days" value="90" defaultChecked />
          90 days
        </label>
        <label>
          <input type="radio" name="days" value="180" />
          180 days
        </label>
      </fieldset>
    </fieldset>
  );
}

export function ResearchControls() {
  const { data: status, retry, refresh: recheck, replace } = usePrivacyRead(readResearchStatus);
  const [change, setChange] = useState<ResearchChange | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const refresh = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const control = useRef<HTMLButtonElement>(null);

  const shortcuts = useRef<HTMLButtonElement>(null);
  const review = useRef(useContext(ShortcutReviewContext));
  useLayoutEffect(() => {
    if (!review.current || status === null) return;
    review.current = false;
    const target = shortcuts.current ?? control.current ?? refresh.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [status]);

  usePrivacyRefresh(recheck, change !== null || saving);

  async function confirm(next: ResearchChange) {
    setChange(null);
    setSaving(true);
    try {
      pending = saveResearchChange(next);
      const saved = await pending;
      invalidateDiscoverEditions();
      if (document.activeElement === remove.current) control.current?.focus();
      setSaveFailed(false);
      replace(saved);
    } catch {
      if (
        document.activeElement === control.current ||
        document.activeElement === remove.current ||
        document.activeElement === shortcuts.current
      )
        refresh.current?.focus();
      setSaveFailed(true);
      replace(false);
    } finally {
      pending = null;
      setSaving(false);
    }
  }

  return (
    <>
      <p role="status" aria-atomic="true">
        {saving
          ? "Saving research settings…"
          : status === null
            ? "Checking research status…"
            : status && <strong>{health(status)}</strong>}
      </p>
      {status === false && (
        <p role="alert">
          {saveFailed
            ? "Couldn’t confirm the change. Refresh research status and try again."
            : "Couldn’t check research status."}
        </p>
      )}
      {status && (
        <>
          <p>
            If you opt in, this server saves the IDs of all shows already in this library. To
            compare picks, it records everyone’s changes, watch marks, votes, seasonal rankings,
            views and actions, including the category and page shown. Rankings include numeric taste
            weights and trait scores. No automatic exports or paid experiments.
          </p>
          {!status.active && status.expiresAt !== null && (
            <p>
              Restarting leaves earlier expiry dates unchanged. Missed activity stays unrecorded.
            </p>
          )}
          <form
            className="research-options"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (saving) return;
              const { revision } = status;
              const fields = new FormData(event.currentTarget);
              setChange(
                status.active
                  ? { action: "stop", revision }
                  : {
                      action: "start",
                      revision,
                      archive: fields.has("archive"),
                      interactions: fields.has("interactions"),
                      providers: fields.has("providers"),
                      shortcutDiagnostics: fields.has("shortcutDiagnostics"),
                      days: fields.get("days") === "180" ? 180 : 90,
                    },
              );
            }}
          >
            {status.active ? (
              <p>
                Collecting for {status.days} days. Archive picks {status.archive ? "on" : "off"}.
                Navigation and media {status.interactions ? "on" : "off"}. Provider details{" "}
                {status.providers ? "on" : "off"}.
              </p>
            ) : (
              <Choices saving={saving} />
            )}
            {status.active && (
              <>
                <Button
                  ref={shortcuts}
                  id="shortcut-diagnostics"
                  type="button"
                  role="switch"
                  aria-label="Shortcut diagnostics"
                  aria-describedby="shortcut-diagnostics-detail"
                  aria-checked={!!status.shortcutDiagnostics}
                  aria-disabled={saving}
                  onClick={() => {
                    if (!saving)
                      setChange({
                        action: "shortcuts",
                        revision: status.revision,
                        shortcutDiagnostics: !status.shortcutDiagnostics,
                      });
                  }}
                >
                  Shortcut diagnostics
                  <strong aria-hidden="true">{status.shortcutDiagnostics ? "On" : "Off"}</strong>
                </Button>
                <p id="shortcut-diagnostics-detail">{shortcutNotice}</p>
              </>
            )}
            <Button
              ref={control}
              type="submit"
              role="switch"
              aria-label="Collect signals"
              aria-checked={status.active}
              aria-disabled={saving}
            >
              Collect signals <strong aria-hidden="true">{status.active ? "On" : "Off"}</strong>
            </Button>
          </form>
          <p>
            Stopping keeps research records until expiry unless you delete them. Separate Discover
            diagnostics last up to 90 UTC days and clear on stop. Backups and exports follow their
            own schedules. Tracking and personalized picks still work with research off.
          </p>
          <ResearchSummary data={status} />
          {status.expiresAt !== null && (
            <Button
              ref={remove}
              type="button"
              aria-disabled={saving}
              onClick={() => {
                if (!saving) setChange({ action: "delete", revision: status.revision });
              }}
            >
              Delete research data
            </Button>
          )}
        </>
      )}
      <Button
        ref={refresh}
        type="button"
        aria-disabled={status === null || saving}
        onClick={() => {
          if (status !== null && !saving) {
            setSaveFailed(false);
            retry();
          }
        }}
      >
        Refresh research status
      </Button>
      {change && (
        <ResearchConfirmation
          change={change}
          close={() => {
            setChange(null);
          }}
          reviewPending={!!(status && status.shortcutReviewPending)}
          confirm={(next) => void confirm(next)}
        />
      )}
    </>
  );
}
