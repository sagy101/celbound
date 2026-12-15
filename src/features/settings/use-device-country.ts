import { useCallback, useRef, useState } from "react";
import { openCountryCache, type CountryCache, type CountryCheck } from "./country-cache";
import { locateCountry } from "./location";
import { observeCountry, type CountryRead } from "./observe-country";

const reading: CountryRead = { status: "reading", country: null };
const unavailable: CountryRead = { status: "unavailable", country: null };

export function useDeviceCountry() {
  const [device, setDevice] = useState(reading);
  const cache = useRef<CountryCache | null>(null);
  const observer = useRef<ReturnType<typeof observeCountry> | null>(null);
  const opening = useRef<Promise<CountryCache> | null>(null);
  const prompt = useRef<CountryCheck | null>(null);

  const cancelLocation = useCallback(() => {
    const check = prompt.current;
    if (!check) return;
    prompt.current = null;
    const owner = cache.current;
    void check.cancel().catch(() => {
      if (cache.current === owner && !prompt.current) setDevice(unavailable);
    });
  }, []);

  const refreshDevice = useCallback(() => {
    if (observer.current) {
      observer.current.refresh();
      return;
    }
    if (opening.current) return;
    const request = openCountryCache();
    opening.current = request;
    void request.then(
      (source) => {
        if (opening.current !== request) {
          source.close();
          return;
        }
        opening.current = null;
        cache.current = source;
        observer.current = observeCountry(source, setDevice);
      },
      () => {
        if (opening.current !== request) return;
        opening.current = null;
        setDevice(unavailable);
      },
    );
  }, []);

  const closeDevice = useCallback(() => {
    cancelLocation();
    opening.current = null;
    observer.current?.stop();
    observer.current = null;
    cache.current?.close();
    cache.current = null;
    setDevice(reading);
  }, [cancelLocation]);

  async function detect(approve: (canceled: () => boolean) => Promise<void>) {
    if (!cache.current || device.status !== "ready") throw Error("Location unavailable");
    const check = cache.current.begin();
    prompt.current = check;
    const canceled = () => prompt.current !== check;
    try {
      if (!(await check.ready) || canceled()) throw Error("Location check canceled");
      const code = await locateCountry();
      if (canceled()) throw Error("Location check canceled");
      await approve(canceled);
      if (canceled() || !(await check.remember(code)) || canceled())
        throw Error("Location check canceled");
      prompt.current = null;
      // The current editor also works without BroadcastChannel.
      observer.current?.refresh();
      return code;
    } finally {
      if (!canceled()) cancelLocation();
    }
  }

  return { device, refreshDevice, closeDevice, detect, cancelLocation };
}
