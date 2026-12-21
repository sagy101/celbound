import { lookup } from "node:dns";
import { get } from "node:https";
import ipaddr from "ipaddr.js";
import { siteOrigin } from "../../lib/shortcut-input";

type Kind = "html" | "image";
interface Resource {
  url: string;
  bytes: Uint8Array;
  type: string;
}

const globalV6 = ipaddr.IPv6.parseCIDR("2000::/3");
const documentationV6 = ipaddr.IPv6.parseCIDR("3fff::/20");

function publicAddress(address: string) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== "unicast") return false;
  // Accept only globally routed IPv6 space, excluding the documentation prefix.
  return ip.kind() === "ipv4" || (ip.match(globalV6) && !ip.match(documentationV6));
}

function resolve(hostname: string, signal: AbortSignal) {
  return new Promise<string | null>((finish) => {
    const stop = () => {
      finish(null);
    };
    signal.addEventListener("abort", stop, { once: true });
    lookup(hostname, { all: true, order: "ipv4first" }, (error, addresses) => {
      signal.removeEventListener("abort", stop);
      if (error || signal.aborted || !addresses.every(({ address }) => publicAddress(address))) {
        finish(null);
      } else finish(addresses[0]?.address ?? null);
    });
  });
}

function destination(value: string, base?: URL) {
  if (value.length > 4096) return null;
  const url = URL.parse(value, base);
  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.origin !== (base?.origin ?? siteOrigin(url.origin))
  )
    return null;
  url.hash = "";
  return url;
}

const media = {
  html: ["text/html", "application/xhtml+xml"],
  image: [
    "image/png",
    "image/x-icon",
    "image/vnd.microsoft.icon",
    "image/ico",
    "application/octet-stream",
  ],
};

function request(url: URL, address: string, signal: AbortSignal, kind: Kind) {
  const limit = kind === "html" ? 2 * 1024 * 1024 : 256 * 1024;
  return new Promise<Resource | URL | null>((finish) => {
    // Numeric connect target, original hostname for Host, SNI and certificate validation.
    const req = get(
      {
        hostname: address,
        servername: url.hostname,
        path: url.pathname + url.search,
        agent: false,
        signal,
        rejectUnauthorized: true,
        headers: {
          Host: url.host,
          Accept: media[kind].join(", "),
          "Accept-Encoding": "identity",
          "User-Agent": "Celbound/1.0",
        },
      },
      (response) => {
        const { statusCode, headers } = response;
        const type = headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        if (statusCode && [301, 302, 303, 307, 308].includes(statusCode)) {
          response.destroy();
          finish(headers.location ? destination(headers.location, url) : null);
          return;
        }
        if (
          statusCode !== 200 ||
          !type ||
          !media[kind].includes(type) ||
          (headers["content-encoding"] && headers["content-encoding"] !== "identity") ||
          Number(headers["content-length"]) > limit
        ) {
          response.destroy();
          finish(null);
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limit) {
            response.destroy();
            finish(null);
          } else chunks.push(chunk);
        });
        response.once("error", () => {
          finish(null);
        });
        response.once("end", () => {
          finish({ url: url.href, type, bytes: Buffer.concat(chunks) });
        });
      },
    );
    req.once("error", () => {
      finish(null);
    });
  });
}

export async function readPublic(
  value: string,
  caller: AbortSignal,
  kind: Kind,
): Promise<Resource | null> {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(6000)]);
  let url = destination(value);
  if (!url || caller.aborted) return null;
  const address = await resolve(url.hostname, signal);
  if (!address) return null;
  for (let hop = 0; hop <= 3 && !signal.aborted; hop++) {
    const result = await request(url, address, signal, kind);
    if (!(result instanceof URL)) return result;
    url = result;
  }
  return null;
}
