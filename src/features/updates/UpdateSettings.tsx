import { createContext, useContext, useRef, type ReactNode } from "react";
import { Button, ReloadButton } from "../../ui/primitives/button";
import { isRelease, releasesUrl } from "./releases";
import { useUpdates } from "./useUpdates";
import "./updates.css";

type Updates = ReturnType<typeof useUpdates>;
const UpdateContext = createContext<Updates | null>(null);

export function UpdateProvider({
  appVersion,
  active,
  children,
}: {
  appVersion: string | undefined;
  active: boolean;
  children: ReactNode;
}) {
  const updates = useUpdates(appVersion ?? "", active);
  return <UpdateContext value={active ? updates : null}>{children}</UpdateContext>;
}

export function UpdateBookmark() {
  const updates = useContext(UpdateContext);
  if (!updates?.release || updates.dismissed) return <i id="update-bookmark" hidden />;
  return (
    <i
      id="update-bookmark"
      className="chapter-bookmark update-mark"
      role="img"
      aria-label="Update available"
    />
  );
}

function CompareReleases() {
  return (
    <p>
      This build can’t be matched to a public release.{" "}
      <a href={releasesUrl} target="_blank" rel="noreferrer">
        Compare releases
      </a>
    </p>
  );
}

function ReleaseCard({ updates }: { updates: Updates }) {
  const { release, dismissed, dismiss } = updates;
  const heading = useRef<HTMLHeadingElement>(null);
  if (!release) return null;
  function decide(action: Parameters<typeof dismiss>[0]) {
    heading.current?.focus({ preventScroll: true });
    dismiss(action);
  }
  return (
    <article className="release-card">
      <h4 tabIndex={-1} ref={heading} aria-live="polite">
        {dismissed ? dismissed + " " + release.tag : release.tag + " available"}
      </h4>
      {dismissed ? (
        <Button
          type="button"
          onClick={() => {
            decide("show");
          }}
        >
          Show release
        </Button>
      ) : (
        <>
          <p className="release-version">Current version {updates.current}</p>
          {release.notes && <p className="release-notes">{release.notes}</p>}
          <p>Back up your data and check the migration notes before upgrading.</p>
          <div>
            <Button asChild>
              <a href={release.url} target="_blank" rel="noreferrer">
                Review release
              </a>
            </Button>
            <Button
              type="button"
              onClick={() => {
                decide("later");
              }}
            >
              Remind me tomorrow
            </Button>
            <Button
              type="button"
              onClick={() => {
                decide("skip");
              }}
            >
              Skip this release
            </Button>
          </div>
        </>
      )}
    </article>
  );
}

function CheckControls({ updates }: { updates: Updates }) {
  const { daily, channel, save, status, checkNow } = updates;
  const busy = status === "checking";
  return (
    <>
      <p id="update-privacy">
        Your server asks GitHub for public releases. GitHub sees the server’s IP address. No library
        data is sent. Nothing installs automatically.
      </p>
      <div className="update-channel">
        <label>
          Release channel
          <select
            value={channel}
            onChange={(e) => {
              save("channel", e.currentTarget.value);
            }}
            disabled={busy}
          >
            <option value="stable">Stable only</option>
            <option value="rc">Stable and RCs</option>
          </select>
        </label>
        <Button
          type="button"
          aria-describedby="update-privacy"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) checkNow();
          }}
        >
          {busy ? "Checking…" : "Check now"}
        </Button>
      </div>
      <label className="update-auto">
        <input
          type="checkbox"
          checked={daily}
          aria-describedby="update-privacy"
          onChange={() => {
            save("daily", daily ? "off" : "on");
          }}
        />
        Check daily on this device
      </label>
      {updates.saveError && (
        <p role="alert">Couldn’t save this choice. Check your browser storage.</p>
      )}
      <div role="status">
        {status === "current" && "You’re up to date on this channel."}
        {(status === "failed" || status === "unavailable") &&
          "Couldn’t check for updates. Try again in a minute."}
      </div>
      <ReleaseCard updates={updates} />
    </>
  );
}

export function UpdateSettings({
  appVersion,
  editing = false,
}: {
  appVersion: string | undefined;
  editing?: boolean;
}) {
  const updates = useContext(UpdateContext);
  const server = updates?.current;
  return (
    <section className="update-settings" aria-labelledby="updates-title">
      <h3 id="updates-title">Updates</h3>
      {server && appVersion && server !== appVersion ? (
        <>
          <p role="status">
            Your server now runs {server}.{" "}
            {editing ? "Finish your edits before reloading." : "Reload to use this version."}
          </p>
          <ReloadButton disabled={editing} />
        </>
      ) : !updates || !appVersion || !isRelease(appVersion) || updates.status === "unknown" ? (
        <CompareReleases />
      ) : (
        <CheckControls updates={updates} />
      )}
    </section>
  );
}
