function manual(reason: string) {
  return new Error(`${reason} Choose a country manually.`);
}

function requestPosition(): Promise<GeolocationPosition> {
  const unavailable = "Location is unavailable on this device.";
  return new Promise((resolve, reject) => {
    try {
      navigator.geolocation.getCurrentPosition(
        resolve,
        ({ code }) => {
          if (code === 1) reject(manual("Location permission was denied."));
          else if (code === 3) reject(manual("Location timed out."));
          else reject(manual(unavailable));
        },
        { maximumAge: 0, timeout: 12_000 },
      );
    } catch {
      // The API may be missing or blocked. Never forward browser location errors.
      reject(manual(unavailable));
    }
  });
}

// Call only from the explicit location action. The caller decides whether the
// result still applies after a pending override or a change of account.
export async function locateCountry(): Promise<string> {
  const { coords } = await requestPosition();
  const { countryAt } = await import("./location-map").catch(() => {
    throw manual("Couldn't load the country map.");
  });
  const code = countryAt(coords);
  if (!code) throw manual("Couldn't identify a single country here.");
  return code;
}
