import { cinemaEnabled, localCinema } from "../../lib/cinema-enabled";

const document = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cinema</title>
<style>html,body,video{width:100%;height:100%;margin:0;background:black}video{display:block;object-fit:contain}</style>
</head><body data-cinema-screen="1"></body></html>`;
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Embedder-Policy": "credentialless",
  "Content-Security-Policy": [
    "default-src 'none'",
    "media-src https://*.real-debrid.com",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "style-src 'unsafe-inline'",
  ].join("; "),
};

export function cinemaScreen(request: Request, denied: Response | undefined) {
  const url = new URL(request.url);
  if (url.pathname !== "/cinema-screen") return;
  // The regular login redirect must never load the sign-in page inside the player.
  if (denied) return new Response(null, { status: 401, headers });
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (
    !cinemaEnabled() ||
    !localCinema(url.hostname) ||
    url.search ||
    (origin !== null && origin !== url.origin) ||
    (site !== null && site !== "same-origin")
  )
    return new Response(null, { status: 404, headers });
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  return new Response(request.method === "HEAD" ? null : document, { headers });
}
