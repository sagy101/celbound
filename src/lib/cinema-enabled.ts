// Server only. This flag also gates research consent independently of the request origin.
export function cinemaEnabled() {
  return process.env.CELBOUND_CINEMA === "1";
}

export function localCinema(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

export function secureCinemaLocation(location: Pick<Location, "protocol" | "hostname">) {
  return (
    !!location.hostname &&
    (location.protocol === "https:" ||
      (location.protocol === "http:" && localCinema(location.hostname)))
  );
}

// Server only. Compare the setting verbatim so URL normalization cannot repair bad configuration.
export function cinemaOriginAllowed(url: URL) {
  if (!cinemaEnabled() || url.username || url.password) return false;
  const origin = process.env.CELBOUND_CINEMA_ORIGIN;
  if (!origin) return localCinema(url.hostname) && secureCinemaLocation(url);
  return (
    url.protocol === "https:" && !url.port && !url.hostname.endsWith(".") && url.origin === origin
  );
}

// Server only. A TLS proxy must preserve Host and overwrite forwarded headers.
// Forwarding can establish HTTPS, never replace the request's authority.
export function cinemaRequestURL(request: Request): URL | null {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (host !== null && host.toLowerCase() !== url.host) return null;

  const forwardedHost = request.headers.get("x-forwarded-host");
  const protocol = request.headers.get("x-forwarded-proto");
  if (request.headers.has("forwarded")) return null;
  if (forwardedHost !== null && forwardedHost.toLowerCase() !== url.host) return null;
  if (process.env.CELBOUND_CINEMA_ORIGIN) {
    if (protocol !== null && protocol !== "https") return null;
    if (url.protocol === "http:") {
      if (!host || protocol !== "https" || url.port) return null;
      url.protocol = "https:";
    }
  } else if (protocol !== null && protocol + ":" !== url.protocol) return null;
  return cinemaOriginAllowed(url) ? url : null;
}
