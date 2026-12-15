const key = "celbound.device-country";
const day = 24 * 60 * 60 * 1000;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") return null;
    throw error;
  }
}

export function clearDeviceCountry(): void {
  storage()?.removeItem(key);
}

function deviceCountry() {
  const stored = storage()?.getItem(key);
  if (!stored) return null;
  const [, code, saved] = /^([A-Z]{2}):(\d+)$/.exec(stored) ?? [];
  const age = Date.now() - Number(saved);
  if (code && age >= 0 && age < day) return { code, expires: Number(saved) + day };
  clearDeviceCountry();
  return null;
}

export function readDeviceCountry(): string | null {
  return deviceCountry()?.code ?? null;
}

export function deviceCountryExpiry(): number {
  return deviceCountry()?.expires ?? 0;
}

export function rememberDeviceCountry(code: string): void {
  if (!/^[A-Z]{2}$/.test(code)) throw new Error("Choose a valid country.");
  const local = storage();
  const message = "This device couldn't save your location. Choose a country manually.";
  if (!local) throw new Error(message);
  try {
    local.setItem(key, `${code}:${String(Date.now())}`);
  } catch (error) {
    if (error instanceof DOMException) throw new Error(message, { cause: error });
    throw error;
  }
}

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
