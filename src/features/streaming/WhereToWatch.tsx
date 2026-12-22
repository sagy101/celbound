import { TicketVisit } from "../shortcuts/use-ticket-search";
import { ShortcutTickets } from "../shortcuts/ShortcutTickets";
import {
  availability,
  deliberate,
  directoryObserver,
  type DirectoryObserver,
} from "./directory-observation";
import { canAnimate, observeMotion } from "../../ui/effects/motion-policy";
import { ViewingAction } from "./ViewingAction";
import { useDialogPress } from "../../ui/use-dialog-press";
import { CloseButton } from "../../ui/primitives/button";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { countryName } from "../settings/catalog";
import { useViewing } from "../settings/viewing";
import type { Listings } from "./listings";
import { RegionalOffers } from "./RegionalOffers";
import { Icon } from "../../ui/primitives/icon";
import { ViewingProgress, type ProgressKeys } from "./ViewingProgress";
import type { ViewingTarget, episodeOptions } from "./viewing-target";
import "./streaming.css";

interface Lookup {
  season?: number | undefined;
  id: number;
  load: (id: number) => Promise<Listings>;
}

type Phase = "open" | "closing" | "closed";

function Availability({
  id,
  load,
  phase,
  season,
  target,
  fallback,
  observer,
}: Lookup & {
  phase: Phase;
  observer?: DirectoryObserver | undefined;
  target: ViewingTarget | null;
  fallback?: Lookup["load"] | undefined;
}) {
  const { country, services, loading, error, openSettings } = useViewing();
  const [data, setData] = useState<Listings | "failed" | null>(null);
  const started = useRef(false);
  const [general, setGeneral] = useState(false);
  const region = loading || error ? null : country;

  // Keep the last visible content while the dialog folds back to its trigger.
  const open = phase === "open";
  const receive = useEffectEvent((result: Listings | "failed") => {
    if (phase === "closing") started.current = false;
    else setData(result);
  });

  // One request returns every region. Always choose from the latest preferences.
  useEffect(() => {
    if (!open || !region || data || started.current) return;
    started.current = true;
    async function lookup() {
      try {
        receive(await load(id));
      } catch {
        receive("failed");
      }
    }
    void lookup();
  }, [id, load, open, region, data]);

  const observed = useRef<Listings | "failed" | null>(null);
  useEffect(() => {
    if (!open || !observer || !region || !data || observed.current === data) return;
    observed.current = data;
    observer.observe(availability(data === "failed" ? "failed" : data[region], services, season));
  }, [open, observer, region, data, services, season]);

  if (phase === "closed") return null;
  const name = region && countryName(region);
  return (
    <>
      {error ? (
        <p role="alert">Couldn’t load viewing settings.</p>
      ) : loading ? (
        <p role="status" className="checking-services">
          Checking viewing settings…
        </p>
      ) : !region || !name ? (
        <p role="status">Choose your viewing country to see local offers.</p>
      ) : data === "failed" ? (
        <>
          <p role="alert">Couldn’t check streaming services.</p>
          <ViewingAction
            onPress={() => {
              started.current = false;
              observed.current = null;
              setData(null);
            }}
          >
            Try again
          </ViewingAction>
        </>
      ) : data ? (
        <RegionalOffers
          id={id}
          country={name}
          target={target}
          choice={data[region]}
          observer={observer}
          services={services}
          season={season}
        />
      ) : (
        <p role="status" className="checking-services">
          Checking streaming services…
        </p>
      )}
      {!loading && !name && (
        <ViewingAction opensDialog onPress={openSettings}>
          Open Settings
        </ViewingAction>
      )}
      {region &&
        fallback &&
        data &&
        (data === "failed" || !data[region]) &&
        (general ? (
          <section aria-label="Series listings">
            <h3>Series listings</h3>
            <Availability id={id} phase={phase} observer={observer} target={null} load={fallback} />
          </section>
        ) : (
          <ViewingAction
            onPress={() => {
              setGeneral(true);
            }}
          >
            Check series listings
          </ViewingAction>
        ))}
    </>
  );
}

// The dialog stays centered as listings arrive. Fold it from the button that opened it.
function unfold(sheet: HTMLDialogElement, trigger: HTMLButtonElement) {
  const box = trigger.getBoundingClientRect();
  const x = String(box.left + box.width / 2 - window.innerWidth / 2);
  const y = String(box.top + box.height / 2 - window.innerHeight / 2);
  return sheet.animate(
    [
      { transform: `translate(${x}px, ${y}px)`, clipPath: "inset(45% 30%)" },
      { transform: "none", clipPath: "inset(0)" },
    ],
    { duration: 190, easing: "cubic-bezier(.16, 1, .3, 1)" },
  );
}

export function WhereToWatch({
  id,
  title,
  season,
  episodes,
  load,
  providers,
  progressKeys,
  onOpen,
  shortcutsOnly = false,
}: Lookup & {
  title: string;
  episodes?: ReturnType<typeof episodeOptions>;
  progressKeys?: ProgressKeys;
  onOpen?: () => void;
  shortcutsOnly?: boolean;
  providers?: string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fold = useRef<Animation | null>(null);
  const label = useId();
  const press = useDialogPress();
  const scope = season ? title + " · Season " + String(season) : title;
  const [phase, setPhase] = useState<Phase>("closed");
  const open = phase !== "closed";
  const [visit, setVisit] = useState<{ id: number; tickets: TicketVisit } | null>(null);
  if (!open && visit) setVisit(null);
  const { setDirectoryOpen, readTarget, loadSeason, reportDirectory } = useViewing();
  const [origin, setOrigin] = useState<DirectoryObserver>();
  const observer = origin?.tmdbId === id ? origin : undefined;
  useEffect(() => {
    if (!open || !setDirectoryOpen) return;
    setDirectoryOpen(true);
    return () => {
      setDirectoryOpen(false);
    };
  }, [open, setDirectoryOpen]);

  useEffect(() => {
    if (!open || !fold.current) return;
    return observeMotion(() => {
      if (!canAnimate()) fold.current?.cancel();
    });
  }, [open]);

  function close() {
    const sheet = dialog.current;
    if (!sheet?.open || sheet.inert) return;
    setPhase("closing");
    const motion = fold.current;
    if (!motion?.currentTime || !canAnimate()) {
      sheet.close();
      return;
    }
    // Return focus and the next Escape to the parent immediately. Keep only
    // the inert painting in the top layer until its reverse fold completes.
    sheet.inert = true;
    sheet.close();
    motion.onfinish = motion.oncancel = () => {
      if (motion !== fold.current) return;
      sheet.inert = false;
      setPhase("closed");
    };
    motion.playbackRate = -1.4;
    motion.play();
  }

  const key = String(id) + "/" + String(season);
  function listings(target: ViewingTarget | null, hidden = false) {
    return (
      <>
        {open && visit && !hidden && (
          <ShortcutTickets
            visit={visit.tickets}
            showId={id}
            title={title}
            target={target}
            active={phase === "open"}
            shortcutsOnly={shortcutsOnly}
          />
        )}
        {!shortcutsOnly && regionalListings(target)}
      </>
    );
  }

  function regionalListings(target: ViewingTarget | null) {
    const goal = target?.episode?.season ?? season;
    if (!goal || !loadSeason) {
      return (
        <Availability
          key={key}
          id={id}
          phase={phase}
          observer={observer}
          target={target}
          load={load}
        />
      );
    }
    return (
      <Availability
        key={key + "/" + String(goal)}
        id={id}
        season={goal}
        observer={observer}
        target={target}
        fallback={load}
        phase={phase}
        load={(id) => loadSeason({ id, season: goal })}
      />
    );
  }
  return (
    <>
      <button
        key={key}
        className="watch-directory"
        title={season ? "Where to watch Season " + String(season) : undefined}
        aria-label={["Where to watch " + scope, providers].filter(Boolean).join(" · ")}
        aria-haspopup="dialog"
        onClick={(event) => {
          setOrigin(
            !shortcutsOnly && reportDirectory && deliberate(event)
              ? directoryObserver(id, reportDirectory)
              : undefined,
          );
          onOpen?.();
          const sheet = dialog.current;
          if (!sheet) return;
          // A quick reopen supersedes the previous fold and its episode selection.
          setVisit((current) => ({ id: (current?.id ?? 0) + 1, tickets: new TicketVisit() }));
          fold.current?.cancel();
          sheet.inert = false;
          sheet.showModal();
          fold.current = canAnimate() ? unfold(sheet, event.currentTarget) : null;
          setPhase("open");
        }}
      >
        <Icon name="screen" />
        {!season && <span>{providers ?? "Where to watch"}</span>}
      </button>
      <dialog
        {...press}
        className="watch-listings"
        ref={dialog}
        aria-labelledby={label}
        onFocus={() => {
          // Reveal keyboard destinations immediately, even during the opening fold.
          const motion = fold.current;
          if (motion?.playState === "running" && motion.playbackRate > 0) motion.finish();
        }}
        onCancel={(event) => {
          if (event.currentTarget !== event.target) return;
          event.preventDefault();
          close();
        }}
        onClose={(event) => {
          if (!event.currentTarget.open && !event.currentTarget.inert) setPhase("closed");
        }}
      >
        <header>
          <CloseButton onClick={close} />
          <h2 id={label}>{scope}</h2>
        </header>
        {readTarget
          ? open && (
              <ViewingProgress
                active={phase === "open"}
                key={key + "/" + String(visit?.id)}
                id={id}
                title={title}
                season={season}
                progressKeys={progressKeys}
                observer={observer}
                episodes={episodes}
              >
                {listings}
              </ViewingProgress>
            )
          : listings(null)}
      </dialog>
    </>
  );
}
