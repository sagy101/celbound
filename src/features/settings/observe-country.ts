import { countryLifetime, type CountryCache } from "./country-cache";

export type CountryRead =
  | { status: "reading" | "unavailable"; country: null }
  | { status: "ready"; country: string | null };

// A notification invalidates an answer, even when an earlier read is still in flight.
export function observeCountry(
  source: Pick<CountryCache, "read" | "subscribe">,
  publish: (state: CountryRead) => void,
) {
  let generation = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function load(current: number) {
    let answer: Awaited<ReturnType<CountryCache["read"]>>;
    try {
      answer = await source.read();
    } catch {
      if (current === generation) publish({ status: "unavailable", country: null });
      return;
    }
    if (current !== generation) return;
    const age = answer ? Date.now() - answer.saved : 0;
    if (answer && age >= 0 && age < countryLifetime) {
      timer = setTimeout(refresh, countryLifetime - age);
      publish({ status: "ready", country: answer.country });
    } else {
      publish({ status: "ready", country: null });
    }
  }

  function refresh() {
    if (stopped) return;
    clearTimeout(timer);
    publish({ status: "reading", country: null });
    void load(++generation);
  }
  const unsubscribe = source.subscribe(refresh);
  refresh();
  function stop() {
    stopped = true;
    generation++;
    clearTimeout(timer);
    unsubscribe();
  }
  return { refresh, stop };
}
