import { useState } from "react";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { readShortcutReview, saveResearchChange } from "./commands";
import { usePrivacyRefresh, useSettingsRead } from "./catalog";
import "./research-notice.css";

async function checkReview() {
  const revision = await readShortcutReview();
  if (revision === "unavailable") throw Error("Shortcut review unavailable");
  return { revision };
}

export function ResearchNotice({ review }: { review: () => void }) {
  const { data, refresh, replace } = useSettingsRead(checkReview);
  const [status, setStatus] = useState<"ready" | "saving" | "error">("ready");
  const saving = status === "saving";
  // A settled choice cannot become pending again in this enrollment.
  // Keep returning to a chapter free of unrelated background requests.
  usePrivacyRefresh(refresh, saving || (!!data && data.revision === null));
  if (!data || data.revision === null) return null;
  const revision = data.revision;
  async function keep(choice: number, button: HTMLButtonElement) {
    if (saving) return;
    setStatus("saving");
    try {
      await saveResearchChange({
        action: "shortcuts",
        revision: choice,
        shortcutDiagnostics: false,
      });
      if (document.activeElement === button)
        document.getElementById("content")?.focus({ preventScroll: true });
      replace({ revision: null });
      setStatus("ready");
    } catch {
      setStatus("error");
      refresh();
    }
  }
  return (
    <section aria-labelledby="research-change" className="research-notice">
      <h2 id="research-change">
        <Icon name="book" />
        Research options changed
      </h2>
      <p>
        Shortcut diagnostics can help explain missed episode links. They’re off by default. Your
        current research settings and end date stay the same.
      </p>
      <div>
        <Button type="button" aria-haspopup="dialog" disabled={saving} onClick={review}>
          Review changes
        </Button>
        <Button
          type="button"
          aria-disabled={saving}
          onClick={(e) => void keep(revision, e.currentTarget)}
        >
          {saving ? "Saving…" : "Keep current settings"}
        </Button>
      </div>
      {status === "error" && (
        <p role="alert">Couldn’t save your choice. Review your settings or try again.</p>
      )}
    </section>
  );
}
