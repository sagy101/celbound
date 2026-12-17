import {
  availability,
  deliberate,
  directoryObserver,
  type DirectoryObserver,
} from "./directory-observation";
import { canAnimate } from "../../ui/effects/motion-policy";
import { useCinema } from "../cinema/context";
import { ViewingAction } from "./ViewingAction";
import { useDialogPress } from "../../ui/use-dialog-press";
import { CloseButton } from "../../ui/primitives/button";
import { useEffect, useId, useRef, useState } from "react";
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

export function Availability({
  id,
  load,
  open,
  season,
  target,
  fallback,
  observer,
}: Lookup & {
  open: boolean;
  observer?: DirectoryObserver | undefined;
  target: ViewingTarget | null;
  fallback?: Lookup["load"] | undefined;
}) {
  const { country, services, loading, error, openSettings } = useViewing();
  const [data, setData] = useState<Listings | "failed" | null>(null);
  const started = useRef(false);
  const [general, setGeneral] = useState(false);
  const region = loading || error ? null : country;

  // One request returns every region. Always choose from the latest preferences.
  useEffect(() => {
    if (!open || !region || data || started.current) return;
    started.current = true;
    async function lookup() {
      try {
        setData(await load(id));
      } catch {
        setData("failed");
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

  if (!open) return null;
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
            <Availability id={id} open={open} observer={observer} target={null} load={fallback} />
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

// The sheet stays centered as progress and listings arrive. Anchor its fold to the opener.
function unfold(sheet: HTMLDialogElement, trigger: HTMLButtonElement) {
  const box = trigger.getBoundingClientRect();
  const x = String(box.left + box.width / 2 - window.innerWidth / 2);
  const y = String(box.top + box.height / 2 - window.innerHeight / 2);
  return sheet.animate(
    [{ transform: `translate(${x}px, ${y}px) scale(.45, .1)` }, { transform: "none" }],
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
}: Lookup & {
  title: string;
  episodes?: ReturnType<typeof episodeOptions>;
  progressKeys?: ProgressKeys;
  onOpen?: () => void;
  providers?: string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const connected = useCinema()?.status === "connected";
  const fold = useRef<Animation | null>(null);
  function close() {
    const sheet = dialog.current;
    if (!sheet || sheet.inert) return;
    const motion = fold.current;
    if (!connected || !motion || !canAnimate()) {
      sheet.close();
      return;
    }
    sheet.inert = true;
    motion.onfinish = motion.oncancel = () => {
      sheet.inert = false;
      sheet.close();
    };
    motion.reverse();
  }
  const label = useId();
  const press = useDialogPress();
  const scope = season ? title + " · Season " + String(season) : title;
  const [open, setOpen] = useState(false);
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

  const key = String(id) + "/" + String(season);
  function listings(target: ViewingTarget | null) {
    const goal = target?.episode?.season ?? season;
    if (!goal || !loadSeason) {
      return (
        <Availability
          key={key}
          id={id}
          open={open}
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
        open={open}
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
            reportDirectory && deliberate(event)
              ? directoryObserver(id, reportDirectory)
              : undefined,
          );
          onOpen?.();
          const sheet = dialog.current;
          if (!sheet) return;
          sheet.showModal();
          fold.current = connected && canAnimate() ? unfold(sheet, event.currentTarget) : null;
          setOpen(true);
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
        onCancel={(event) => {
          if (event.currentTarget !== event.target || !connected) return;
          event.preventDefault();
          close();
        }}
        onClose={(event) => {
          setOpen(event.currentTarget.open);
        }}
      >
        <header>
          <CloseButton onClick={close} />
          <h2 id={label}>{scope}</h2>
        </header>
        {readTarget
          ? open && (
              <ViewingProgress
                key={key}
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
