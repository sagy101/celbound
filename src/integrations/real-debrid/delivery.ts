import { isPlaybackFile } from "../../domain/playback/media";
import { rankCandidates } from "../../domain/playback/selection";
import { z } from "zod";
import type { VideoCandidate } from "../../lib/cinema";
import { check, RealDebridError, restrictedLink, type Api } from "./transport";

export const transfer = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) });
const row = transfer.extend({
  hash: z
    .string()
    .regex(/^[0-9a-f]{40}$/i)
    .toLowerCase(),
  status: z.string(),
});
const file = z.object({
  id: z.int().positive(),
  path: z.string().max(1024),
  bytes: z.int().positive(),
  selected: z.union([z.literal(0), z.literal(1)]),
});
const details = row.extend({
  files: z.array(file).max(500),
  links: z.array(z.string().max(4096)),
  progress: z.number().min(0).max(100),
});
const generated = z.object({
  filename: z.string(),
  filesize: z.int().positive(),
  download: z.string().max(4096),
});
type Details = z.infer<typeof details>;

export function validated(candidate: VideoCandidate) {
  if (
    !/^[a-f0-9]{40}$/.test(candidate.hash) ||
    !Number.isSafeInteger(candidate.fileIndex) ||
    candidate.fileIndex < 0 ||
    candidate.fileIndex >= 500 ||
    (candidate.bytes !== null &&
      (!Number.isSafeInteger(candidate.bytes) || candidate.bytes <= 0)) ||
    !isPlaybackFile(candidate.filename)
  )
    throw new RealDebridError("unsafe");
  return { ...candidate };
}

export function checkedFile(data: Details, candidate: VideoCandidate) {
  const target = data.files[candidate.fileIndex];
  const ids = new Set(data.files.map((item) => item.id));
  if (
    !target ||
    ids.size !== data.files.length ||
    target.path.split("/").at(-1) !== candidate.filename ||
    (candidate.bytes !== null && target.bytes !== candidate.bytes)
  )
    throw new RealDebridError("unsafe");
  let pack = false;
  for (const item of data.files) {
    if (/[\\\p{C}]/u.test(item.path) || item.path.split("/").includes(".."))
      throw new RealDebridError("unsafe");
    if (item === target) continue;
    if (item.selected !== 0 || item.path.split("/").at(-1) === candidate.filename)
      throw new RealDebridError("unsafe");
    if (/\.(?:txt|nfo|srt|vtt|ass|png|jpe?g)$/i.test(item.path)) continue;
    if (!/\.(?:mp4|webm|mkv)$/i.test(item.path)) throw new RealDebridError("unsafe");
    pack = true;
  }
  // Only an otherwise valid transfer with an unselected sibling video is skippable.
  return pack ? null : target;
}

export function confirmed(
  data: Details,
  candidate: VideoCandidate,
  selected = checkedFile(data, candidate),
) {
  const [link] = data.links;
  if (
    data.status !== "downloaded" ||
    data.progress !== 100 ||
    data.files[candidate.fileIndex]?.selected !== 1 ||
    data.links.length !== 1 ||
    !restrictedLink(link)
  )
    throw new RealDebridError("unsafe");
  if (!selected) return null;
  return { link, candidate: { ...candidate, bytes: selected.bytes } };
}

export async function info(api: Api, signal: AbortSignal, id: string, hash: string) {
  const { data } = await api(signal, "torrents/info/" + id, details);
  if (data.id !== id || data.hash !== hash) throw new RealDebridError("unsafe");
  return data;
}

export function list(api: Api, signal: AbortSignal) {
  return api(signal, "torrents?limit=5000", z.array(row).max(5000));
}

const active = new Set(["magnet_conversion", "queued", "downloading", "compressing", "uploading"]);

export function activeTransfer(status: string) {
  return active.has(status);
}

type Owns = (id: string, hash: string) => boolean;

function indexDownloads(
  { data, total }: Awaited<ReturnType<typeof list>>,
  candidates: readonly VideoCandidate[],
  excluded?: Set<string>,
  owns?: Owns,
) {
  const wanted = new Set(candidates.map(({ hash }) => hash));
  const repeatedId = new Set(data.map(({ id }) => id)).size !== data.length;
  // Preparation requires a complete, unambiguous inventory. Keep the existing
  // ready scan independent of the count header and page limit.
  if (excluded && (repeatedId || total !== String(data.length) || data.length >= 5000))
    for (const hash of wanted) excluded.add(hash);
  const downloaded = new Map<string, string | null>();
  if (repeatedId) return downloaded;
  for (const { id, hash, status } of data) {
    if (!wanted.has(hash)) continue;
    const repeated = downloaded.has(hash);
    if (excluded) {
      const reusable =
        status === "downloaded" ||
        activeTransfer(status) ||
        (status === "waiting_files_selection" && owns?.(id, hash));
      if (repeated || !reusable) excluded.add(hash);
    }
    // Repeated hashes cannot identify a single transfer, even if only one is ready.
    downloaded.set(hash, status === "downloaded" && !repeated ? id : null);
  }
  return downloaded;
}

async function* inspectDownloads(
  api: Api,
  signal: AbortSignal,
  candidates: readonly VideoCandidate[],
  limit: 2 | 3,
  excluded?: Set<string>,
  owns?: Owns,
) {
  const choices = candidates.map(validated);
  const downloaded = indexDownloads(await list(api, signal), choices, excluded, owns);
  const ready = choices.filter((candidate) => downloaded.get(candidate.hash));
  const ranked = rankCandidates(
    ready.map((candidate) => ({ candidate, ready: true })),
    Date.now(),
  );
  for (const candidate of ranked) {
    const id = downloaded.get(candidate.hash);
    if (!id) continue;
    // One details read per hash. A rejected pack also spends that read.
    downloaded.delete(candidate.hash);
    const match = confirmed(await info(api, signal, id, candidate.hash), candidate);
    if (!match) excluded?.add(candidate.hash);
    yield match;
    if (--limit === 0) return;
  }
}

export async function readyFile(
  api: Api,
  signal: AbortSignal,
  candidates: readonly VideoCandidate[],
) {
  let skippedPack = false;
  for await (const match of inspectDownloads(api, signal, candidates, 2)) {
    if (match) return match;
    skippedPack = true;
  }
  if (skippedPack) throw new RealDebridError("unsafe");
  return null;
}

export async function readyChoices(
  api: Api,
  signal: AbortSignal,
  candidates: readonly VideoCandidate[],
  excluded?: Set<string>,
  owns?: Owns,
) {
  const choices = [];
  for await (const match of inspectDownloads(api, signal, candidates, 3, excluded, owns)) {
    if (match) choices.push({ candidate: match.candidate, ready: true });
  }
  // Provider details can fill in missing sizes and change the final order.
  return rankCandidates(choices, Date.now());
}

// The isolated player makes the first media request. Bind its policy to one
// canonical delivery origin without altering the provider's signed URL.
export function deliveryOrigin(url: string): string {
  if (url.length > 4096 || /[\s\\#\p{C}]|%(?![\da-f]{2})/iu.test(url))
    throw new RealDebridError("unsafe");
  const parsed = URL.parse(url);
  if (
    parsed?.href !== url ||
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+real-debrid\.com$/.test(parsed.hostname) ||
    parsed.hostname === "api.real-debrid.com" ||
    parsed.hostname === "www.real-debrid.com" ||
    parsed.pathname === "/" ||
    /%(?:2f|5c|00|0d|0a)/i.test(parsed.pathname)
  )
    throw new RealDebridError("unsafe");
  return parsed.origin;
}

export async function deliver(
  api: Api,
  signal: AbortSignal,
  choice: ReturnType<typeof confirmed> | null,
) {
  if (!choice) throw new RealDebridError("unsafe");
  const { link, candidate } = choice;
  const { bytes } = candidate;
  const { data } = await api(signal, "unrestrict/link", generated, { link });
  try {
    if (data.filename !== candidate.filename || data.filesize !== bytes)
      throw new RealDebridError("unsafe");
    deliveryOrigin(data.download);
    const key = [candidate.hash, candidate.fileIndex, bytes].join(":");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    check(signal);
    return {
      bytes,
      url: data.download,
      cut: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
        "",
      ),
    };
  } catch {
    // Unrestrict has already changed account history, even if the media was unusable.
    throw new RealDebridError("reconcile");
  }
}

export function waitForTransfer(signal: AbortSignal) {
  check(signal);
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, 3000);
    function stop() {
      clearTimeout(timer);
      reject(new RealDebridError("cancelled"));
    }
    signal.addEventListener("abort", stop, { once: true });
  });
}
