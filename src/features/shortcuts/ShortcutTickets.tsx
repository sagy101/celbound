import { useState } from "react";
import { useTicketMotion } from "./use-ticket-motion";
import { ticketKey, useTicketSearch, type TicketVisit } from "./use-ticket-search";
import type { Resolution, Shortcut, ShortcutTarget } from "../../lib/shortcut";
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
  visit: TicketVisit;
}

export function ShortcutTickets({
  showId,
  title,
  target,
  active,
  shortcutsOnly,
  visit,
}: TicketsProps) {
  const {
    shortcuts,
    autoLookup,
    shortcutRevision,
    loading,
    shortcutsLoading = loading,
    error,
    openSettings,
  } = useViewing();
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
          key={ticketKey(service, goal, autoLookup !== false, shortcutRevision)}
          service={service}
          goal={goal}
          active={active}
          visit={visit}
        />
      ))}
    </section>
  );
}

function Ticket({
  service,
  goal,
  active,
  visit,
}: {
  service: Shortcut;
  goal: ShortcutTarget;
  active: boolean;
  visit: TicketVisit;
}) {
  const { result, find, cancel } = useTicketSearch(service, goal, active, visit);
  const [expanded, expand] = useState(false);
  const panel = useTicketMotion();
  const { name, origin } = service;
  const episode = goal.season && goal.episode ? episodeCode(goal.season, goal.episode) : null;
  const subject = episode ?? goal.title;
  const kind = typeof result === "object" ? result.kind : result;
  const badge = (
    <>
      <ServiceMark service={service} />
      <span>
        <bdi>{name}</bdi>
        <small>{new URL(origin).hostname}</small>
      </span>
    </>
  );

  if (kind === "changed")
    return (
      <p className="shortcut-ticket-changed" role="status">
        {name} changed. Reopen Where to watch for your latest shortcuts.
      </p>
    );

  function ticket() {
    if (result === "pending")
      return <Printing service={service} task={episode ? "episode" : "series"} onCancel={cancel} />;
    if (!result)
      return (
        <button
          className="shortcut-ticket-strip"
          type="button"
          onClick={() => void find()}
          aria-label={"Find " + subject + " on " + name}
        >
          {badge}
          <strong>
            <Icon name="search" /> Find
          </strong>
        </button>
      );
    if (result !== "failed" && result.kind === "choices")
      return (
        <>
          <button
            className="shortcut-ticket-strip"
            type="button"
            onClick={() => {
              expand(!expanded);
            }}
            aria-expanded={expanded}
            aria-label={"Review matches on " + name}
          >
            {badge}
            <strong>
              Review <Icon name={expanded ? "close" : "next"} />
            </strong>
          </button>
          {expanded && (
            <div className="shortcut-ticket-links">
              <p>{episode ? "Check the episode before opening" : "Choose a series"}</p>
              {result.links.slice(0, 3).map(({ href, label }) => (
                <a
                  key={href}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={label + " on " + name}
                >
                  <bdi>{label}</bdi> ↗
                </a>
              ))}
            </div>
          )}
        </>
      );

    const { href, label, action } = destination(service, goal, result, episode);
    return (
      <a
        className="shortcut-ticket-strip"
        href={href}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
      >
        {badge}
        <strong>{action} ↗</strong>
      </a>
    );
  }

  return (
    <div className="shortcut-ticket" ref={restoreViewingFocus} role="group" aria-label={name}>
      <div
        key={expanded ? "review" : (kind ?? "manual")}
        ref={panel}
        className="shortcut-ticket-body"
        data-result={kind}
      >
        {ticket()}
      </div>
    </div>
  );
}

function destination(
  service: Shortcut,
  goal: ShortcutTarget,
  result: Resolution | "failed",
  episode: string | null,
) {
  const { name } = service;
  if (result !== "failed") {
    const match = result.links[0];
    if (match && result.kind === "episode" && episode)
      return { href: match.href, label: "Open " + episode + " on " + name, action: episode };
    if (match && result.kind === "series")
      return { href: match.href, label: "Open series on " + name, action: "Series" };
  }
  const href = searchLink(service, goal);
  if (service.search) return { href, label: "Search " + name, action: "Search" };
  return {
    href,
    label: "Search Google for " + (episode ?? goal.title) + " on " + name,
    action: "Google",
  };
}
