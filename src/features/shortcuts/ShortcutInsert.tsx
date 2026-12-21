import { useLayoutEffect, useRef, useState } from "react";
import type { Shortcut, Inspection } from "../../lib/shortcut";
import { siteOrigin } from "../../lib/shortcut-input";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { inspectSite } from "./commands";
import { Printing } from "./Printing";
import { ShortcutDetails } from "./ShortcutDetails";

interface Props {
  value: Shortcut[];
  initial: Shortcut | null;
  onApply: (service: Shortcut) => void;
  onCancel: () => void;
  onRemove: (() => void) | undefined;
}

export function ShortcutInsert({ value, initial, onApply, onCancel, onRemove }: Props) {
  const [website, setWebsite] = useState(initial?.origin ?? "");
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<Inspection | null>(null);
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{
    task: "setup" | "assist";
    controller: AbortController;
  } | null>(null);
  const [choosing, setChoosing] = useState(!initial);
  const entry = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!request) entry.current?.focus();
    return () => {
      request?.controller.abort();
    };
  }, [choosing, request]);

  function review(origin: string, info: Inspection | null, assist = false) {
    const previous = draft?.origin === origin ? draft : null;
    const name = previous?.name ?? info?.name ?? new URL(origin).hostname;
    setDraft({
      id: initial?.id ?? crypto.randomUUID(),
      origin,
      name: name.slice(0, 48),
      mode: previous?.mode ?? "title",
      icon: assist ? previous?.icon : (info?.icon ?? previous?.icon),
      search: info?.search ?? previous?.search,
    });
    setResult(info);
    setChoosing(false);
    setError("");
  }

  async function begin(task: "setup" | "manual" | "assist") {
    const origin = siteOrigin(website);
    if (!origin) {
      setError("Use the HTTPS homepage without a path or sign-in details.");
      return;
    }
    if (value.some((item) => item.origin === origin && item.id !== initial?.id)) {
      setError("This site already has a shortcut. Edit it instead.");
      return;
    }
    if (task === "manual") {
      review(origin, null);
      return;
    }
    const controller = new AbortController();
    setRequest({ task, controller });
    setError("");
    try {
      const info = await inspectSite(origin, task === "assist", controller.signal);
      if (!controller.signal.aborted) review(origin, info, task === "assist");
    } catch {
      if (!controller.signal.aborted)
        setError("Couldn’t check this site. Try again or set up manually.");
    } finally {
      if (!controller.signal.aborted) setRequest(null);
    }
  }

  if (request)
    return (
      <Printing
        task={request.task}
        onCancel={() => {
          request.controller.abort();
          setRequest(null);
        }}
      />
    );
  const cancel = (
    <Button type="button" onClick={onCancel}>
      Cancel
    </Button>
  );
  if (choosing || !draft)
    return (
      <div className="shortcut-editor-insert">
        <label>
          Website
          <input
            ref={entry}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            maxLength={300}
            value={website}
            onChange={(event) => {
              setWebsite(event.target.value);
              setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void begin("setup");
              }
            }}
          />
        </label>
        <p>Check the public homepage for an icon and search box, or enter the details yourself.</p>
        {error && <p role="alert">{error}</p>}
        <div className="shortcut-editor-actions shortcut-editor-setup">
          <Button
            type="button"
            className="shortcut-editor-print"
            onClick={() => {
              void begin("setup");
            }}
          >
            <Icon name="search" />
            Check site
          </Button>
          <Button
            type="button"
            onClick={() => {
              void begin("manual");
            }}
          >
            Set up manually
          </Button>
          {cancel}
        </div>
      </div>
    );

  return (
    <ShortcutDetails
      draft={draft}
      setDraft={setDraft}
      entry={entry}
      result={result}
      error={error}
      setError={setError}
      onApply={onApply}
      onCancel={onCancel}
      onRemove={onRemove}
      onChangeSite={() => {
        setChoosing(true);
        setError("");
      }}
      onAssist={() => {
        void begin("assist");
      }}
    />
  );
}
