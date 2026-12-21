import { useState, type Ref, type Dispatch, type SetStateAction } from "react";
import { shortcutSchema, type Shortcut, type Inspection } from "../../lib/shortcut";
import { learnSearch } from "../../lib/shortcut-input";
import { searchLink } from "../../lib/shortcut-url";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { ShortcutIcon } from "./ShortcutIcon";

const sample = { title: "CelboundTest", season: 1, episode: 2 };
const results = {
  detected: "Search found. Test it before saving.",
  assisted: "AI suggested a search. Test it before saving.",
  manual: "No search confirmed. You can add one below.",
  unavailable: "Couldn’t reach this site. You can set it up manually.",
};

interface Props {
  draft: Shortcut;
  setDraft: Dispatch<SetStateAction<Shortcut | null>>;
  entry: Ref<HTMLInputElement>;
  result: Inspection | null;
  error: string;
  setError: (message: string) => void;
  onApply: (service: Shortcut) => void;
  onRemove: (() => void) | undefined;
  onCancel: () => void;
  onChangeSite: () => void;
  onAssist: () => void;
}
export function ShortcutDetails({
  draft,
  setDraft,
  entry,
  result,
  error,
  setError,
  onApply,
  onCancel,
  onRemove,
  onChangeSite,
  onAssist,
}: Props) {
  const [iconBusy, setIconBusy] = useState(false);
  const template = draft.search?.trim()
    ? learnSearch(draft.origin, draft.search.trim())
    : undefined;
  const shortcut = { ...draft, search: template ?? undefined };
  function apply(item: Shortcut) {
    if (template === null) {
      setError("Paste the search URL from this site containing CelboundTest, or clear it.");
      return;
    }
    const valid = shortcutSchema.safeParse(item);
    if (!valid.success) {
      setError("Enter a service name of up to 48 visible characters.");
      return;
    }
    onApply(valid.data);
  }
  return (
    <div className="shortcut-editor-insert">
      <div className="shortcut-editor-actions">
        <strong>{new URL(draft.origin).hostname}</strong>
        <Button type="button" disabled={iconBusy} onClick={onChangeSite}>
          Change site
        </Button>
      </div>
      {result && (
        <p role="status" className="shortcut-editor-stamp">
          {results[result.status]}
        </p>
      )}
      <label>
        Service name
        <input
          ref={entry}
          maxLength={48}
          value={draft.name}
          autoComplete="off"
          onChange={(event) => {
            setDraft({ ...draft, name: event.target.value });
            setError("");
          }}
        />
      </label>
      <ShortcutIcon
        service={draft}
        busy={iconBusy}
        onBusy={setIconBusy}
        onChange={(icon) => {
          setDraft((prev) => (prev ? { ...prev, icon } : null));
        }}
      />
      {result?.canAssist && !draft.search && (
        <div className="shortcut-editor-actions">
          <p>
            Send only search form hints to the configured AI provider. A request may cost money.
          </p>
          <Button type="button" onClick={onAssist} disabled={iconBusy}>
            <Icon name="discover" />
            Try paid AI
          </Button>
        </div>
      )}
      <label>
        Search URL
        <input
          value={draft.search ?? ""}
          onChange={(event) => {
            setError("");
            const text = event.target.value;
            setDraft({ ...draft, search: learnSearch(draft.origin, text.trim()) ?? text });
          }}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={2048}
        />
      </label>
      {template ? (
        <>
          <label className="shortcut-editor-mode">
            <input
              type="checkbox"
              checked={draft.mode === "episode"}
              onChange={(event) => {
                setDraft({ ...draft, mode: event.target.checked ? "episode" : "title" });
              }}
            />
            Include season and episode in search terms
          </label>
          <p>Find can also check alternate titles and episode pages on this site.</p>
          <a
            className="paper-button"
            target="_blank"
            rel="noreferrer"
            href={searchLink(shortcut, sample)}
          >
            Test search <Icon name="next" />
          </a>
        </>
      ) : (
        <p>
          Optional. Search this site for <strong>CelboundTest</strong> and paste only the public
          results URL here. Leave blank to search this site with Google.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="shortcut-editor-actions">
        <Button
          type="button"
          className="shortcut-editor-print"
          disabled={iconBusy}
          onClick={() => {
            apply(shortcut);
          }}
        >
          <Icon name="check" />
          Apply shortcut
        </Button>
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
        {onRemove && (
          <Button type="button" onClick={onRemove}>
            <Icon name="dismiss" />
            Remove shortcut
          </Button>
        )}
      </div>
    </div>
  );
}
