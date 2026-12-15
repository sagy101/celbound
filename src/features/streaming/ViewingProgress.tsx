import { restoreViewingFocus, ViewingAction } from "./ViewingAction";
import { useEffect, useState, type ReactNode } from "react";
import { deepEqual } from "@tanstack/react-router";
import { useViewing } from "../settings/viewing";
import { episodeCode } from "../show/components/show-print";
import type { EpisodeChoice } from "./episode-request";
import type { ViewingTarget, episodeOptions } from "./viewing-target";

type Target = ViewingTarget | null;

// Eligibility for a search and overall progress can change without moving the bookmark.
function sameEpisode(previous: Target, next: Target) {
  return (
    previous?.episode &&
    previous.addedAt === next?.addedAt &&
    previous.title === next.title &&
    deepEqual(previous.episode, next.episode)
  );
}

function description(target: Target) {
  const next = target?.episode;
  if (next) return episodeCode(next.season, next.episode);
  if (!target) return "Series listings";
  if (target.completed) return "Completed";
  return target.upcoming ? "Upcoming" : "No unwatched episodes aired";
}

function Bookmark({
  target,
  title,
  chosen,
}: {
  target: ViewingTarget;
  title: string;
  chosen: boolean;
}) {
  const { episode, upcoming } = target;
  return (
    <div className="viewing-bookmark" role="status">
      {title !== target.title && <b>{target.title}</b>}
      {episode && <span>{chosen ? "Selected episode" : "Next unwatched"}</span>}
      <strong>{description(target)}</strong>
      {episode?.name && <b>{episode.name}</b>}
      {upcoming && <span>Next air date · {upcoming}</span>}
    </div>
  );
}

export interface ProgressKeys {
  automatic: string;
  selected: string;
}

interface ProgressProps {
  id: number;
  title: string;
  season?: number | undefined;
  progressKeys?: ProgressKeys | undefined;
  children: (target: Target) => ReactNode;
}
export function ViewingProgress({
  episodes = [],
  ...props
}: ProgressProps & { episodes?: ReturnType<typeof episodeOptions> | undefined }) {
  const [choice, choose] = useState<EpisodeChoice>();
  const current =
    choice &&
    episodes.find(
      (e) => e.id === choice.id && e.number === choice.number && e.addedAt === choice.addedAt,
    );
  const withdrawn = choice && !current;
  return (
    <>
      {(episodes.length > 0 || choice) && (
        <label className="viewing-choice" ref={restoreViewingFocus}>
          Episode
          <select
            value={withdrawn ? "withdrawn" : (choice?.id ?? "")}
            onChange={(event) => {
              const selected = episodes.find((e) => String(e.id) === event.currentTarget.value);
              if (event.currentTarget.value && !selected) return;
              choose(
                selected && { id: selected.id, number: selected.number, addedAt: selected.addedAt },
              );
            }}
          >
            <option value="">Automatic</option>
            {withdrawn && (
              <option value="withdrawn" disabled>
                Unavailable
              </option>
            )}
            {episodes.map((e) => (
              <option key={e.id} value={e.id}>
                {String(e.number).padStart(2, "0")}
              </option>
            ))}
          </select>
        </label>
      )}
      {withdrawn ? (
        <Unavailable />
      ) : (
        <ProgressCheck
          {...props}
          key={choice?.id ?? "auto"}
          choice={choice}
          choiceName={current?.name}
        />
      )}
    </>
  );
}

function Unavailable() {
  return <p role="alert">This episode is no longer available. Choose another episode.</p>;
}

function ProgressCheck({
  id,
  title,
  season,
  progressKeys,
  choice,
  choiceName,
  children,
}: ProgressProps & { choice?: EpisodeChoice | undefined; choiceName?: string | undefined }) {
  const { readTarget, issueDate } = useViewing();
  const scopeKey = choice ? progressKeys?.selected : progressKeys?.automatic;
  const [attempt, retry] = useState(0);
  const [shown, setShown] = useState<Target>();
  const [latest, setLatest] = useState<Target | "failed">();
  useEffect(() => {
    if (!readTarget) return;
    let generation = 0;
    function check() {
      if (!readTarget || document.visibilityState === "hidden") return;
      const request = ++generation;
      setLatest(undefined);
      void readTarget(id, season, choice).then(
        (target) => {
          if (generation !== request) return;
          setShown((previous) =>
            previous === undefined || sameEpisode(previous, target) ? target : previous,
          );
          setLatest(target);
        },
        () => {
          if (generation !== request) return;
          setShown(undefined);
          setLatest("failed");
        },
      );
    }
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      generation++;
      document.removeEventListener("visibilitychange", check);
    };
  }, [id, season, choice, choiceName, readTarget, attempt, issueDate, scopeKey]);
  const pending = latest === undefined;
  const failed = latest === "failed";
  if (choice && !pending && !failed && !latest?.episode) return <Unavailable />;
  const changed = !pending && !failed && !deepEqual(latest, shown);
  const hidden = pending || changed;
  const scope = season ? "Season " + String(season) : "series";
  return (
    <>
      {shown && !failed && (
        <Bookmark chosen={!!choice} title={title} key={shown.episode?.id} target={shown} />
      )}
      {pending && (
        <p className="checking-services" role="status">
          Checking your progress…
        </p>
      )}
      {failed && (
        <>
          <p role="alert">
            Couldn’t check your progress.{!choice && ` Showing ${scope} listings.`}
          </p>
          <ViewingAction
            onPress={() => {
              retry(attempt + 1);
            }}
          >
            Retry progress
          </ViewingAction>
        </>
      )}
      {changed && (
        <>
          <p role="status">
            Your library now shows {latest && latest.title !== shown?.title && latest.title + " · "}
            {description(latest)}
            {latest?.episode?.name && " · " + latest.episode.name}
          </p>
          <ViewingAction
            onPress={() => {
              setShown(latest);
            }}
          >
            Refresh episode
          </ViewingAction>
        </>
      )}
      <div ref={hidden ? undefined : restoreViewingFocus} hidden={hidden}>
        {failed ? !choice && children(null) : shown !== undefined && children(shown)}
      </div>
    </>
  );
}
