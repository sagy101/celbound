import { useCallback, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { listServices } from "../streaming/commands";
import { countryName, useCatalog } from "./catalog";

interface Selection {
  selected: number[];
  onChange: (services: number[]) => void;
}

function RegionalServices({ region, selected, onChange }: Selection & { region: string }) {
  const [query, setQuery] = useState("");
  const load = useCallback(() => listServices(region), [region]);
  const { data, retry, retryFocus } = useCatalog(load);
  if (data === null) return <p role="status">Loading services…</p>;
  if (data === false)
    return (
      <>
        <p role="alert">Couldn’t load services for {countryName(region)}.</p>
        <Button type="button" ref={retryFocus} onClick={retry}>
          Retry services
        </Button>
      </>
    );
  if (!data.length)
    return <p role="status">No services listed for {countryName(region)}. Try another country.</p>;

  const term = query.trim().toLowerCase();
  const filtered = data.filter((service) => service.name.toLowerCase().includes(term));
  const names = new Map<string, number>();
  for (const { name } of data) names.set(name, (names.get(name) ?? 0) + 1);

  const unavailable = selected.filter((id) => !data.some((service) => service.id === id));
  return (
    <>
      <input
        type="search"
        aria-label="Search services"
        placeholder="Search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      {unavailable.length > 0 && (
        <p>
          {unavailable.length} selected but unlisted in {countryName(region)}. We’ll keep your
          choices.
        </p>
      )}
      {filtered.length === 0 ? (
        <p role="status">No matches. Try a different name.</p>
      ) : (
        <div className="service-options">
          {filtered.map(({ id, name, logo }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(event) => {
                  onChange(
                    event.target.checked
                      ? [...selected, id]
                      : selected.filter((item) => item !== id),
                  );
                }}
              />
              {logo && (
                <img
                  src={logo}
                  alt=""
                  width={28}
                  height={28}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              )}
              <span>
                {name}
                {names.get(name) !== 1 && " · " + String(id)}
              </span>
            </label>
          ))}
        </div>
      )}
      <small>Services by JustWatch via TMDB.</small>
    </>
  );
}

export function ServicePicker({
  region,
  selected,
  onChange,
}: Selection & { region: string | null }) {
  return (
    <fieldset className="my-services">
      <legend>My services</legend>
      <div className="service-count">
        <p>
          {selected.length
            ? String(selected.length) + " selected"
            : "Choose subscriptions to show first."}
        </p>
        <Button
          aria-disabled={!selected.length}
          type="button"
          onClick={() => {
            if (selected.length) onChange([]);
          }}
        >
          Clear all
        </Button>
      </div>
      {region ? (
        <RegionalServices region={region} selected={selected} onChange={onChange} />
      ) : (
        <p>Choose a country or use your location to see services.</p>
      )}
    </fieldset>
  );
}
