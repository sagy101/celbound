import "@tanstack/react-start/server-only";
import type { PlaybackMedia } from "../../lib/cinema";
import { deliveryOrigin } from "./delivery";
import { RealDebridError } from "./transport";

async function metadata(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!deliveryOrigin(url).endsWith(".download.real-debrid.com"))
    throw new RealDebridError("unsafe");
  const response = await fetch(url, {
    method: "HEAD",
    cache: "no-store",
    credentials: "omit",
    redirect: "manual",
    referrerPolicy: "no-referrer",
    signal,
  });
  signal.throwIfAborted();
  if (response.redirected) throw new RealDebridError("unsafe");
  return response;
}

// Resolve the provider's routing hop before pinning the native player's single
// media origin. No account header, automatic redirect or media body is needed.
export async function remoteMedia(
  media: PlaybackMedia,
  operation: AbortSignal,
): Promise<PlaybackMedia> {
  try {
    const signal = AbortSignal.any([operation, AbortSignal.timeout(12000)]);
    let url = media.url;
    let response = await metadata(url, signal);
    if (response.status === 302) {
      const location = response.headers.get("location");
      if (!location || location === url) throw new RealDebridError("unsafe");
      url = location;
      response = await metadata(url, signal);
    }
    if (
      response.status !== 200 ||
      response.headers.get("content-length") !== String(media.bytes) ||
      response.headers.get("accept-ranges")?.toLowerCase() !== "bytes"
    )
      throw new RealDebridError("unsafe");
    return { ...media, url };
  } catch {
    // Issuance already happened. Do not retry or expose a signed address.
    throw new RealDebridError("reconcile");
  }
}
