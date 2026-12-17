import { rankCandidates } from "../../domain/playback/selection";
import { z } from "zod";
import type { VideoCandidate } from "../../lib/cinema";
import { check, RealDebridError, request, type Api } from "./transport";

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
    (candidate.bytes !== null && target.bytes !== candidate.bytes) ||
    data.files.some(
      (item) =>
        /[\\\p{C}]/u.test(item.path) ||
        item.path.split("/").includes("..") ||
        (item !== target &&
          (item.selected !== 0 || !/\.(?:txt|nfo|srt|vtt|ass|png|jpe?g)$/i.test(item.path))),
    )
  )
    throw new RealDebridError("unsafe");
  return target;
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
    selected.selected !== 1 ||
    data.links.length !== 1 ||
    !link ||
    !/^https:\/\/real-debrid\.com\/d\/[A-Za-z0-9_-]+$/.test(link)
  )
    throw new RealDebridError("unsafe");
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

export async function readyFile(
  api: Api,
  signal: AbortSignal,
  candidates: readonly VideoCandidate[],
) {
  const choices = candidates.map(validated);
  const { data } = await list(api, signal);
  const ids = new Set<string>();
  const downloaded = new Map<string, string | null>();
  for (const { id, hash, status } of data) {
    if (ids.has(id)) return null;
    ids.add(id);
    // Repeated hashes cannot identify a single transfer, even if only one is ready.
    downloaded.set(hash, status === "downloaded" && !downloaded.has(hash) ? id : null);
  }
  const ready = choices.filter((candidate) => downloaded.get(candidate.hash));
  const [candidate] = rankCandidates(
    ready.map((candidate) => ({ candidate, ready: true })),
    Date.now(),
  );
  if (!candidate) return null;
  const id = downloaded.get(candidate.hash);
  if (!id) return null;
  return confirmed(await info(api, signal, id, candidate.hash), candidate);
}

async function probe(url: string, signal: AbortSignal, bytes: number, filename: string) {
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+real-debrid\.com\//i.test(url))
    throw new RealDebridError("unsafe");
  const mime = filename.toLowerCase().endsWith(".mp4") ? "video/mp4" : "video/webm";
  await request(url, signal, { headers: { Range: "bytes=0-0" } }, async (response) => {
    const reader = response.body?.getReader();
    if (!reader) throw new RealDebridError("unsafe");
    try {
      if (
        response.status !== 206 ||
        response.headers.get("Content-Range") !== "bytes 0-0/" + String(bytes) ||
        response.headers.get("Content-Type")?.split(";")[0]?.toLowerCase() !== mime ||
        (await reader.read()).value?.length !== 1 ||
        !(await reader.read()).done
      )
        throw new RealDebridError("unsafe");
    } finally {
      await reader.cancel();
    }
  });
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
    await probe(data.download, signal, bytes, candidate.filename);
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
