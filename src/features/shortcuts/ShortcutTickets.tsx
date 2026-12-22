import { useTicketSearch, type TicketResult } from "./use-ticket-search";
import type { Shortcut, ShortcutTarget } from "../../lib/shortcut";
import { searchLink } from "../../lib/shortcut-url";
import { Icon } from "../../ui/primitives/icon";
import { useViewing } from "../settings/viewing";
import { episodeCode } from "../show/components/show-print";
import type { ViewingTarget } from "../streaming/viewing-target";
import { restoreViewingFocus, ViewingAction } from "../streaming/ViewingAction";
import { Printing } from "./Printing";
import { ServiceMark } from "./ServiceMark";
import "./shortcut-tickets.css";

interface TicketsProps {
  showId: number;
  title: string;
  target: ViewingTarget | null;
  active: boolean;
  shortcutsOnly: boolean;
}

export function ShortcutTickets({ showId, title, target, active, shortcutsOnly }: TicketsProps) {
  const { shortcuts, loading, shortcutsLoading = loading, error, openSettings } = useViewing();
  if (shortcutsLoading || error || !shortcuts?.length) {
    if (!shortcutsOnly) return null;
    if (shortcutsLoading)
      return (
        <p role="status" className="checking-services">
          Checking viewing settings…
        </p>
      );
    return (
      <>
        <p role="status">{error ? "Couldn’t load viewing settings." : "No shortcuts saved."}</p>
        <ViewingAction opensDialog onPress={openSettings}>
          Open Settings
        </ViewingAction>
      </>
    );
  }
  const next = target?.ambiguous ? null : target?.episode;
  const goal: ShortcutTarget = {
    title: target?.title ?? title,
    showId,
    ...(next && { season: next.season, episode: next.episode, name: next.name }),
  };
  return (
    <section className="shortcut-tickets" aria-label="My shortcuts">
      <h3>My shortcuts</h3>
      {shortcuts.map((service) => (
        <Ticket
          key={JSON.stringify([service.id, service.origin, service.search, service.mode, goal])}
          service={service}
          goal={goal}
          active={active}
        />
      ))}
    </section>
  );
}

function Ticket({
  service,
  goal,
  active,
}: {
  service: Shortcut;
  goal: ShortcutTarget;
  active: boolean;
}) {
  const { trigger, panel, result, find, cancel } = useTicketSearch(service, goal, active);
  const { name, origin, search } = service;
  const episode = goal.season && goal.episode ? episodeCode(goal.season, goal.episode) : null;
  const subject = episode ?? goal.title;
  const badge = (
    <>
      <ServiceMark service={service} />
      <span>
        <bdi>{name}</bdi>
        <small>{new URL(origin).hostname}</small>
      </span>
    </>
  );
  const expanded = !!result && result !== "failed";
  const pending = result === "pending";
  const collapse = expanded && !pending;
  if (collapse && result.kind === "changed")
    return (
      <p className="shortcut-ticket-changed" role="status">
        {name} changed. Reopen Where to watch for your latest shortcuts.
      </p>
    );
  return (
    <div className="shortcut-ticket" ref={restoreViewingFocus}>
      <div className="shortcut-ticket-strip">
        {(!!search || !!episode) && (
          <button
            type="button"
            ref={trigger}
            onClick={collapse ? cancel : () => void find()}
            aria-disabled={pending}
            aria-expanded={expanded}
            aria-label={collapse ? "Close search on " + name : "Find " + subject + " on " + name}
          >
            {badge}
            <Icon name={collapse ? "close" : result === "failed" ? "retry" : "search"} />
          </button>
        )}
        {!search && (
          <a
            href={searchLink(service, goal)}
            target="_blank"
            rel="noreferrer"
            aria-label={"Search Google for " + subject + " on " + name}
          >
            {!episode && badge}
            <strong>Google {!episode && <Icon name="search" />}</strong>
          </a>
        )}
        <a
          href={origin}
          target="_blank"
          rel="noreferrer"
          aria-label={"Open " + name + " homepage"}
          title="Open homepage"
        >
          ↗
        </a>
      </div>
      <div className="shortcut-ticket-body" ref={panel}>
        {result === "pending" ? (
          <Printing task={goal.episode ? "episode" : "series"} onCancel={cancel} />
        ) : (
          result && <TicketLinks result={result} service={service} goal={goal} />
        )}
      </div>
    </div>
  );
}

function TicketLinks({
  result,
  service,
  goal,
}: {
  result: Exclude<TicketResult, "pending">;
  service: Shortcut;
  goal: ShortcutTarget;
}) {
  const kind = result === "failed" ? "failed" : result.kind;
  const action =
    kind === "episode" && goal.season && goal.episode
      ? "Open " + episodeCode(goal.season, goal.episode)
      : kind === "series"
        ? "Open series"
        : null;
  const note = {
    changed: "",
    failed: "Couldn’t check this site. Try the search directly.",
    choices: goal.episode ? "Check the episode before opening" : "Choose a series",
    series: goal.episode ? "Series found. Episode unconfirmed." : "",
    episode: "",
    search: goal.episode ? "No confirmed episode." : "No confirmed series.",
  }[kind];
  return (
    <div className="shortcut-ticket-links" role="status">
      {note && <p>{note}</p>}
      {result !== "failed" &&
        kind !== "search" &&
        result.links.slice(0, 3).map(({ href, label }) => (
          <a
            key={href}
            href={href}
            target="_blank"
            rel="noreferrer"
            aria-label={(action ?? label) + " on " + service.name}
          >
            {kind === "episode" && <Icon name="check" />}
            <bdi>{action ?? label}</bdi> ↗
          </a>
        ))}
      {service.search && kind !== "episode" && (
        <a href={searchLink(service, goal)} target="_blank" rel="noreferrer">
          <Icon name="search" /> Search {service.name} ↗
        </a>
      )}
    </div>
  );
}
