import { restoreViewingFocus } from "./ViewingAction";
import { Icon } from "../../ui/primitives/icon";
import type { Listings, Service } from "./listings";
import { useSeriesLinks, type SeriesLinks } from "./use-series-links";
import type { ViewingTarget } from "./viewing-target";
import { providers as registry } from "../../integrations/wikidata/providers";
import { providerSearch } from "./provider-search";

function searchFor(service: Pick<Service, "id" | "name">, { title, episode }: ViewingTarget) {
  return providerSearch(
    service,
    episode
      ? { title, season: episode.season, episode: episode.episode }
      : { title, seriesOnly: true },
  );
}

function Providers({
  items,
  links,
  target,
}: {
  items: Service[];
  links?: SeriesLinks | undefined;
  target?: ViewingTarget | null | undefined;
}) {
  return (
    <dd>
      {items.map(({ id, name, logo }) => {
        const url = links?.[id];
        const search = target && !target.ambiguous && searchFor({ id, name }, target);
        const service = (
          <span>
            {logo && (
              <img
                src={logo}
                referrerPolicy="no-referrer"
                alt=""
                width="28"
                height="28"
                onError={(event) => {
                  event.currentTarget.hidden = true;
                }}
              />
            )}
            {name}
          </span>
        );
        return (
          <div className="viewing-service" key={id}>
            {url ? (
              <a
                ref={restoreViewingFocus}
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer"
                aria-label={"Open series on " + name}
              >
                {service}
                <b>Open series ↗</b>
              </a>
            ) : (
              service
            )}
            {search && (
              <a
                ref={restoreViewingFocus}
                key={search.href}
                className="viewing-search"
                href={search.href}
                target="_blank"
                rel="noreferrer"
                aria-label={search.label}
              >
                <Icon name="search" />
                {target.episode ? "Search Google" : "Search Google for the series"} ↗
              </a>
            )}
          </div>
        );
      })}
    </dd>
  );
}

// Search suggestions never enter the local offers or the official-link resolver.
function UnconfirmedSearches({
  hasListings,
  matches,
  services,
  target,
}: {
  hasListings: boolean;
  matches: Service[];
  services: number[];
  target: ViewingTarget;
}) {
  if (target.ambiguous) return null;
  const suggestions = registry
    .filter(
      ([id]) =>
        !hasListings || (services.includes(id) && !matches.some((service) => service.id === id)),
    )
    .sort(([a], [b]) => Number(services.includes(b)) - Number(services.includes(a)))
    .map(([id, name]) => {
      const search = searchFor({ id, name }, target);
      return (
        search && (
          <a
            ref={restoreViewingFocus}
            key={search.href}
            href={search.href}
            target="_blank"
            rel="noreferrer"
            aria-label={search.label}
          >
            <Icon name="search" /> {name} ↗
          </a>
        )
      );
    });
  if (!suggestions.some(Boolean)) return null;
  return (
    <div className="viewing-suggestions">
      {hasListings && <strong>Availability unconfirmed</strong>}
      <span>Search Google for this {target.episode ? "episode" : "series"}</span>
      {suggestions}
    </div>
  );
}

export function RegionalOffers({
  id,
  country,
  choice,
  services,
  season,
  target,
}: {
  id: number;
  country: string;
  choice: Listings[string] | undefined;
  services: number[];
  season?: number | undefined;
  target?: ViewingTarget | null;
}) {
  const subscriptions = choice?.offers.find((o) => o.label === "Subscription")?.providers;
  const { links, message } = useSeriesLinks(id, subscriptions);
  const matches = subscriptions?.filter((p) => services.includes(p.id)) ?? [];
  const remaining = subscriptions?.filter((p) => !services.includes(p.id)) ?? [];
  const listedTarget = target?.episode && !season ? null : target;
  return (
    <>
      <div role="status" className="regional-offers">
        {services.length > 0 && subscriptions && !matches.length && (
          <p>No subscription matches your services here.</p>
        )}
        {choice ? (
          <dl key={country + services.join(",")}>
            {matches.length > 0 && (
              <div className="matched-services">
                <dt>My services · Subscription</dt>
                <Providers items={matches} links={links} target={listedTarget} />
              </div>
            )}
            {choice.offers.map(({ label, services: names, providers }) => {
              const subscription = label === "Subscription";
              const items = subscription ? remaining : providers;
              if (subscription && subscriptions && !remaining.length) return null;
              return (
                <div key={label}>
                  <dt>{subscription && matches.length ? "Other subscriptions" : label}</dt>
                  {items?.length ? (
                    <Providers
                      items={items}
                      links={subscription ? links : undefined}
                      target={subscription ? listedTarget : null}
                    />
                  ) : (
                    <dd>{names.join(" · ")}</dd>
                  )}
                </div>
              );
            })}
          </dl>
        ) : (
          <p key={country}>Availability unconfirmed. No listings in your region.</p>
        )}
        {target && (
          <UnconfirmedSearches
            key={country + ":" + services.join(",")}
            hasListings={!!choice}
            matches={matches}
            services={services}
            target={target}
          />
        )}
        {message && <small>{message}</small>}
      </div>
      {choice && (
        <a
          ref={restoreViewingFocus}
          key={choice.link}
          href={choice.link}
          target="_blank"
          rel="noreferrer"
        >
          Open TMDB guide <Icon name="next" />
        </a>
      )}
      <small>{season ? "Season listings by JustWatch" : "Series listings by JustWatch"}</small>
    </>
  );
}
