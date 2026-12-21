import { ShowEditionLine, type ReadEdition } from "../show/components/ShowEditionLine";
import { generation } from "../research/visit";
import type { SearchChoice, SearchResult } from "./choice";
import { tmdbImageUrl } from "../../integrations/tmdb/image";
import { remakeLabels } from "../show/remake-labels";
import { isNavigationClick } from "../../ui/navigation-click";
import { useEffect, useState, type MouseEvent } from "react";
import { Story } from "../preview/Story";
import { previewHref, usePreview } from "../preview/use-preview";
import type { Details } from "../preview/details";
import type { Listings } from "../streaming/listings";
import { useSearchInput } from "../../ui/use-search-input";
import { CatalogImage } from "../../ui/catalog-image";
import { rowId, useSearchInsert } from "./search-insert";
import { Icon } from "../../ui/primitives/icon";
import type { SearchHit } from "../show/types";
import type { SearchTitle } from "../show/library-views";
import { AddShow, type AddActions } from "./AddShow";
import { libraryMatches, useSearchResults } from "./search-results";
import "./search.css";

import { destinations } from "../../ui/destinations";
function Commands({ query }: { query: string }) {
  const term = query.toLowerCase();
  const matches = destinations.filter(({ label }) => `Go to ${label}`.toLowerCase().includes(term));
  if (!matches.length) return null;
  return (
    <section className="search-commands">
      <h2>Commands</h2>
      {matches.map((command) => (
        <a data-stock={command.stock} key={command.href} href={command.href}>
          <Icon name={command.icon} />
          <span>Go to {command.label}</span>
          <kbd aria-hidden="true">G {command.key}</kbd>
          <Icon name="next" />
        </a>
      ))}
    </section>
  );
}

const previewLinkId = (id: number) => rowId(id) + "-link";

type ReportChoice = (data: SearchChoice) => Promise<void>;

function Result({
  hit,
  rank,
  surface,
  onChoice,
  title,
  pick,
  open,
}: {
  hit: SearchResult<SearchHit>;
  rank: number;
  surface: SearchChoice["surface"];
  onChoice: ReportChoice | undefined;
  title: string;
  open: (hit: SearchHit, link: HTMLAnchorElement) => void;
  pick: (hit: SearchHit) => void;
}) {
  function choose(event: MouseEvent, selection: SearchChoice["selection"]) {
    const grant = hit.searchGrant;
    if (!grant || !onChoice || !event.isTrusted || document.visibilityState !== "visible") return;
    void onChoice({ grant, tmdbId: hit.tmdbId, rank, surface, selection }).catch(() => {
      console.warn("Could not record this Search choice");
    });
  }
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (!isNavigationClick(event)) return;
    choose(event, hit.inLibrary ? "guide" : "preview");
    if (!hit.inLibrary) event.preventDefault();
    open(hit, event.currentTarget);
  }
  const content = (
    <>
      <span className="search-poster" aria-hidden="true">
        {hit.posterPath ? (
          <CatalogImage src={tmdbImageUrl("w92", hit.posterPath)}>
            <i />
          </CatalogImage>
        ) : (
          <i />
        )}
      </span>
      <span className="search-result-text">
        <strong>{hit.name}</strong>
        {hit.firstAirDate && <small>{hit.firstAirDate.slice(0, 4)}</small>}
      </span>
      {hit.inLibrary ? <span className="search-badge">In library</span> : null}
      <Icon name="next" />
    </>
  );
  return (
    <li id={rowId(hit.tmdbId)}>
      {hit.inLibrary ? (
        <a href={`/show/${String(hit.tmdbId)}`} onClick={follow}>
          {content}
        </a>
      ) : (
        <>
          <a
            className="search-preview"
            id={previewLinkId(hit.tmdbId)}
            href={previewHref(hit.tmdbId)}
            onPointerDown={(e) => {
              // Touch can defer :active until the story covers the result.
              if (e.pointerType !== "touch") return;
              e.currentTarget.toggleAttribute("data-pressed", e.isPrimary);
              // Keep capture on the link if a failed poster is replaced mid-press.
              if (e.isPrimary) e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onLostPointerCapture={(e) => {
              e.currentTarget.removeAttribute("data-pressed");
            }}
            onClick={follow}
          >
            {content}
          </a>
          <button
            type="button"
            className="quick-add"
            title="Add"
            aria-label={"Add " + title}
            onClick={(event) => {
              if (isNavigationClick(event)) choose(event, "quick-add");
              pick(hit);
            }}
          >
            <Icon name="addVolume" />
          </button>
        </>
      )}
    </li>
  );
}
export function SearchPage({
  shows,
  onChoice,
  catalogConfigured = true,
  read,
  readEdition,
  lookup,
  search,
  preview,
  add,
}: {
  read?: (id: number) => Promise<Details>;
  readEdition?: ReadEdition | undefined;
  lookup?: (id: number) => Promise<Listings>;
  shows: SearchResult<SearchTitle>[];
  onChoice?: ReportChoice;
  catalogConfigured?: boolean;
  search: (query: string) => Promise<SearchResult<SearchHit>[]>;
} & AddActions) {
  const { value, setValue, input } = useSearchInput();
  const story = usePreview();
  const [visit] = useState(() => generation);
  async function report(data: SearchChoice) {
    if (visit === generation) await onChoice?.(data);
  }
  const query = value.trim();
  const { enough, result, retry } = useSearchResults(catalogConfigured ? query : "", search);
  const { picked, pick, back, open, added } = useSearchInsert(
    input,
    story.open,
    !enough || !!result,
  );
  // Forward may replace an unsubmitted picker. Keep a submitted one mounted
  // behind the preview until success or explicit cancellation after a failure.
  const [submitted, setSubmitted] = useState(false);
  if (story.id !== null && picked && !submitted) back();
  useEffect(() => {
    // If the write failed behind the modal, its Retry control could not take focus.
    if (submitted && story.id === null && document.activeElement === document.body)
      document.querySelector<HTMLButtonElement>(".search-confirm:enabled")?.focus();
  }, [submitted, story.id]);
  const submit: AddActions["add"] = async (id, range) => {
    setSubmitted(true);
    const outcome = await add(id, range);
    // An older save may finish after a new visit opened another guide.
    // Always close the picker, but only remember the series we opened.
    if (outcome === "opened") added();
    else back();
    setSubmitted(false);
  };
  const local = libraryMatches(shows, query);
  const ids = new Set(local.map((hit) => hit.tmdbId));
  const hits =
    result?.kind === "ready"
      ? [...local, ...result.hits.filter((hit) => !ids.has(hit.tmdbId))]
      : local;
  const label = remakeLabels(hits);
  const item = hits.find((h) => h.tmdbId === story.id);
  return (
    <div className="search-page">
      {catalogConfigured && story.id !== null && (
        <Story
          key={story.id}
          id={story.id}
          fallbackFocusId={previewLinkId(story.id)}
          poster={item?.posterPath ? tmdbImageUrl("w500", item.posterPath) : null}
          title={item?.name ?? ""}
          premiere={item?.firstAirDate?.slice(0, 4) ?? null}
          rating={
            readEdition && (
              <ShowEditionLine id={story.id} season={1} firstRelease read={readEdition} />
            )
          }
          close={story.close}
          read={read}
          lookup={lookup}
        >
          {(info) => {
            const target =
              item ??
              (info && story.id !== null
                ? {
                    tmdbId: story.id,
                    name: info.title,
                    firstAirDate: null,
                    posterPath: null,
                    inLibrary: info.inLibrary,
                  }
                : null);
            return (
              target &&
              !target.inLibrary && (
                <button
                  type="button"
                  disabled={submitted}
                  onClick={() => {
                    pick(target, story.close);
                  }}
                >
                  Add to library
                </button>
              )
            );
          }}
        </Story>
      )}
      {picked ? (
        <AddShow
          hit={picked}
          title={label(picked)}
          preview={preview}
          add={submit}
          back={() => {
            setSubmitted(false);
            back();
          }}
        />
      ) : (
        <>
          <div className="search-index">
            <label className="search-field">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Search shows and commands"
                placeholder="Search shows and commands"
                ref={input}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                }}
              />
            </label>
            {!catalogConfigured && (
              <div className="search-line">
                <p>
                  {story.id === null
                    ? "Searching your library and commands. Set the TMDB read token to find new shows."
                    : "This preview needs a TMDB read token. Search your library and commands here."}
                </p>
                {query && !local.length && <p role="status">No matches in your library.</p>}
              </div>
            )}
            {catalogConfigured && query && (
              <div className="search-line">
                {!enough && <p role="status">Type two characters to search TMDB.</p>}
                {enough && !result && (
                  <p className="search-pending" role="status">
                    Searching TMDB…
                  </p>
                )}
                {result?.kind === "error" && (
                  <div role="alert">
                    <span>Anime catalog search is unavailable.</span>{" "}
                    <button
                      type="button"
                      onClick={() => {
                        input.current?.focus();
                        retry();
                      }}
                    >
                      Retry search
                    </button>
                  </div>
                )}
                {result?.kind === "ready" && (
                  <p role="status">
                    {hits.length
                      ? String(hits.length) + (hits.length === 1 ? " show found" : " shows found")
                      : "No shows found."}
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="search-columns">
            {query && (
              <section className="search-results" aria-label="Shows">
                <ul>
                  {hits.map((hit, index) => (
                    <Result
                      onChoice={onChoice && report}
                      rank={index + 1}
                      surface={index < local.length ? "library" : "catalog"}
                      open={open}
                      title={label(hit)}
                      hit={hit}
                      key={hit.tmdbId}
                      pick={pick}
                    />
                  ))}
                </ul>
              </section>
            )}
            <Commands query={query} />
          </div>
        </>
      )}
    </div>
  );
}
