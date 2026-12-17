// Server only. An installation must explicitly allow setup on this device.
export function cinemaEnabled() {
  return process.env.CELBOUND_CINEMA === "1";
}

export function localCinema(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}
