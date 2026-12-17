import { useCallback, useId, useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { useCinema } from "../cinema/context";
import { invalidateDiscoverEditions } from "../discover/edition-cache";
import type { ResearchChange, ResearchStatus } from "../research/model";
import { usePrivacyRefresh, useSettingsRead } from "./catalog";
import { readResearchStatus, saveResearchChange } from "./commands";
import {
  ResearchConfirmation,
  cinemaNotice,
  cinemaSearchNotice,
  tasteNotice,
  utc,
} from "./ResearchConfirmation";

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

function Choices({ saving, cinema }: { saving: boolean; cinema: boolean }) {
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
      {cinema && (
        <>
          <label>
            <input
              type="checkbox"
              name="cinema"
              aria-describedby={id + "-cinema " + id + "-search"}
            />
            Include Cinema playback and search diagnostics
          </label>
          <p id={id + "-cinema"}>{cinemaNotice}</p>
          <p id={id + "-search"}>{cinemaSearchNotice}</p>
        </>
      )}
      <label>
        <input
          type="checkbox"
          name="providers"
          aria-describedby={id + "-providers " + id + "-taste"}
        />
        Include provider details
      </label>
      <p id={id + "-providers"}>
        Saves original titles, synopses, popularity, scores and vote counts when available. No extra
        requests. Archive details require both provider details and archive picks.
      </p>
      <p id={id + "-taste"}>{tasteNotice}</p>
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
  const cinema = useCinema() !== null;
  const { data: status, retry, refresh: recheck, replace } = usePrivacyRead(readResearchStatus);
  const [change, setChange] = useState<ResearchChange | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const refresh = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const control = useRef<HTMLButtonElement>(null);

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
      if (document.activeElement === control.current || document.activeElement === remove.current)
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
            views and actions. Rankings include numeric taste weights and trait scores. No automatic
            exports or paid experiments.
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
                      ...(fields.has("cinema") && { cinema: true, cinemaSearch: true }),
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
                {cinema && (
                  <>
                    {" "}
                    Cinema playback {status.cinema ? "on" : "off"}. Cinema search diagnostics{" "}
                    {status.cinemaSearch ? "on" : "off"}.
                  </>
                )}
              </p>
            ) : (
              <Choices saving={saving} cinema={cinema} />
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
          confirm={() => void confirm(change)}
        />
      )}
    </>
  );
}
