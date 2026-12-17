import { rankCandidates } from "../../domain/playback/selection";
import { z } from "zod";
import type { VideoCandidate } from "../../lib/cinema";
import { check, RealDebridError, type Api } from "./transport";

const transfer = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) });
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

function validated(candidate: VideoCandidate) {
  if (
    !/^[a-f0-9]{40}$/.test(candidate.hash) ||
    !Number.isSafeInteger(candidate.fileIndex) ||
    candidate.fileIndex < 0 ||
    candidate.fileIndex >= 500 ||
    !/^[^\\/\p{C}]{1,255}\.(mp4|webm)$/iu.test(candidate.filename)
  )
    throw new RealDebridError("unsafe");
  return { ...candidate };
}

function checkedFile(data: Details, candidate: VideoCandidate) {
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

function confirmed(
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
    !link ||
    !/^https:\/\/real-debrid\.com\/d\/[A-Za-z0-9_-]+$/.test(link)
  )
    throw new RealDebridError("unsafe");
  if (!selected) return null;
  return { link, candidate: { ...candidate, bytes: selected.bytes } };
}

async function info(api: Api, signal: AbortSignal, id: string, hash: string) {
  const { data } = await api(signal, "torrents/info/" + id, details);
  if (data.id !== id || data.hash !== hash) throw new RealDebridError("unsafe");
  return data;
}

function list(api: Api, signal: AbortSignal) {
  return api(signal, "torrents?limit=5000", z.array(row).max(5000));
}

async function* inspectDownloads(
  api: Api,
  signal: AbortSignal,
  candidates: readonly VideoCandidate[],
  limit: 2 | 3,
) {
  const choices = candidates.map(validated);
  const { data } = await list(api, signal);
  const ids = new Set<string>();
  const downloaded = new Map<string, string | null>();
  for (const { id, hash, status } of data) {
    if (ids.has(id)) return;
    ids.add(id);
    // Repeated hashes cannot identify a single transfer, even if only one is ready.
    downloaded.set(hash, status === "downloaded" && !downloaded.has(hash) ? id : null);
  }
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
    yield confirmed(await info(api, signal, id, candidate.hash), candidate);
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
) {
  const choices = [];
  for await (const match of inspectDownloads(api, signal, candidates, 3)) {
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

function wait(signal: AbortSignal) {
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

async function createTransfer(api: Api, signal: AbortSignal, hash: string) {
  const { data: before, total } = await list(api, signal);
  if (
    total !== String(before.length) ||
    before.length >= 5000 ||
    before.some((entry) => entry.hash === hash)
  )
    throw new RealDebridError("conflict");
  const {
    data: { id },
  } = await api(
    signal,
    "torrents/addMagnet",
    transfer,
    { magnet: "magnet:?xt=urn:btih:" + hash },
    201,
  );
  if (before.some((entry) => entry.id === id)) throw new RealDebridError("conflict");
  return id;
}

export async function prepare(
  api: Api,
  signal: AbortSignal,
  choice: VideoCandidate,
  authorized: boolean,
  progress?: (percent: number) => void,
) {
  const candidate = validated(choice);
  const { hash } = candidate;
  if (!authorized || !rankCandidates([{ candidate, ready: false }], Date.now()).length)
    throw new RealDebridError("unsafe");
  const id = await createTransfer(api, signal, hash);
  let selected: z.infer<typeof file> | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (attempt) await wait(signal);
    const data = await info(api, signal, id, hash);
    progress?.(data.progress);
    if (data.status === "downloaded" || data.status === "waiting_files_selection") {
      const target = checkedFile(data, candidate);
      if (!target) throw new RealDebridError("unsafe");
      if (
        selected &&
        (target.id !== selected.id ||
          target.bytes !== selected.bytes ||
          target.path !== selected.path)
      )
        throw new RealDebridError("unsafe");
      if (data.status === "downloaded") return confirmed(data, candidate, target);
      if (!selected) {
        await api(
          signal,
          "torrents/selectFiles/" + id,
          z.null(),
          { files: String(target.id) },
          204,
        );
        selected = target;
      }
    } else if (
      !["magnet_conversion", "queued", "downloading", "compressing", "uploading"].includes(
        data.status,
      )
    )
      throw new RealDebridError("unavailable");
  }
  throw new RealDebridError("timeout");
}
