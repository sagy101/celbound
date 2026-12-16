import { exposed } from "../../ui/focus-visible";
import { Icon } from "../../ui/primitives/icon";
import { ReadingInsert } from "../../ui/primitives/reading-insert";
import type { DiscoverCard } from "./types";
import "./pick-note.css";

function Wildcard({ card }: { card: DiscoverCard }) {
  const { score, contrast } = card;
  return (
    <ReadingInsert
      className="pick-insert"
      icon="star"
      accessibleLabel="Wildcard for variety. How was it picked?"
      label={
        <span>
          <span className="pick-orbit" aria-hidden="true" />
          <strong>Wildcard</strong> <small>For variety</small>
        </span>
      }
    >
      {contrast && (
        <dl className="pick-contrast">
          <div>
            <dt>Genre match</dt>
            <dd>{contrast.familiar}</dd>
          </div>
          <div>
            <dt>No signal yet</dt>
            <dd>{contrast.different}</dd>
          </div>
        </dl>
      )}
      <p>
        {score
          ? "Among similarly rated picks, we look for something unfamiliar and steer away from patterns with negative feedback. Scores and popularity break ties."
          : "We look for something unfamiliar and steer away from patterns with negative feedback. When scores are missing, popularity can break ties."}
      </p>
    </ReadingInsert>
  );
}

// One source can appear on several cards. Keep the reader on this copy.
function returnToTitle(link: HTMLAnchorElement | null) {
  if (!link) return;
  return () => {
    if (document.activeElement !== link) return;
    const title = link.closest(".discover-copy")?.querySelector<HTMLAnchorElement>("h3 a");
    const { top, bottom } = link.getBoundingClientRect();
    // Don't move focus back to a card the reader has scrolled past.
    if (bottom <= 0 || top >= innerHeight) return;
    queueMicrotask(() => {
      if (
        link.isConnected ||
        !title?.isConnected ||
        document.activeElement !== document.body ||
        document.querySelector("dialog[open]")
      )
        return;
      title.focus({ preventScroll: true });
      if (!exposed(title))
        title.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
    });
  };
}

const library = "Your library favours ";
export function PickNote({
  card,
  reason,
  sourceStock,
}: {
  card: DiscoverCard;
  reason: string;
  sourceStock?: string | undefined;
}) {
  if (card.wildcard) return <Wildcard card={card} />;
  if (!reason || reason === "A wildcard") return null;
  const { source } = card;
  const prefix =
    source?.title.trim() &&
    !source.ambiguous &&
    Number.isSafeInteger(source.tmdbId) &&
    source.tmdbId > 0 &&
    ["Recommended by fans of ", "Sequel to "].find((text) => reason === text + source.title);
  return (
    <p className="discover-why">
      {source && prefix ? (
        <a
          ref={returnToTitle}
          data-credit={[card.id, card.tmdbId, source.tmdbId].join("-")}
          href={"/show/" + String(source.tmdbId)}
        >
          <span className="pick-source" data-stock={sourceStock} aria-hidden="true">
            <Icon name="library" />
          </span>
          <span>
            {prefix}
            <strong>{source.title}</strong>
          </span>
          <Icon name="next" />
        </a>
      ) : reason.startsWith(library) ? (
        <>
          {library}
          <strong>{reason.slice(library.length)}</strong>
        </>
      ) : (
        reason
      )}
    </p>
  );
}
