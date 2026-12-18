import { secureCinemaLocation } from "../../lib/cinema-enabled";
import { readBoundedJson } from "../../lib/bounded-json";
import { z } from "zod";

export const refusalCodes = [
  "file-refused",
  "transfer-limit",
  "network-refused",
  "transfer-invalid",
  "traffic-exhausted",
  "file-unavailable",
] as const;

export const failureSchema = z.enum([
  ...refusalCodes,
  "authorization",
  "cancelled",
  "conflict",
  "rate-limit",
  "reconcile",
  "timeout",
  "unavailable",
  "unsafe",
  "unsupported",
]);
type Failure = z.infer<typeof failureSchema>;

export class RealDebridError extends Error {
  constructor(readonly code: Failure) {
    super(code);
  }
}

export function check(signal: AbortSignal) {
  if (signal.aborted)
    throw new RealDebridError(
      signal.reason instanceof DOMException && signal.reason.name === "TimeoutError"
        ? "timeout"
        : "cancelled",
    );
}

async function request<T>(
  url: string,
  parent: AbortSignal,
  options: RequestInit,
  read: (response: Response, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(12000)]);
  check(signal);
  try {
    const response = await fetch(url, {
      ...options,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal,
    });
    check(signal);
    if (response.redirected) throw new RealDebridError("unsafe");
    const parsed = await read(response, signal);
    check(signal);
    return parsed;
  } catch (error) {
    if (error instanceof RealDebridError) throw error;
    check(signal);
    // Transport, JSON and schema errors can contain bearer tokens or signed URLs.
    throw new RealDebridError("unavailable");
  }
}

function retryAt(header: string | null) {
  if (header && /^\d+$/.test(header)) return Date.now() + 1000 * Number(header);
  const date = header && Date.parse(header);
  return date && date > Date.now() ? date : Date.now() + 60000;
}

const root = "https://api.real-debrid.com/rest/1.0/";
const profile = z.object({ type: z.string(), premium: z.int().nonnegative() });

// Numeric errors documented at https://api.real-debrid.com/. Never forward
// provider text or interpret a mixed success and error response as a refusal.
const refusals = new Map<number, (typeof refusalCodes)[number]>([
  [28, "file-refused"],
  [35, "file-refused"],
  [21, "transfer-limit"],
  [36, "transfer-limit"],
  [22, "network-refused"],
  [29, "transfer-invalid"],
  [30, "transfer-invalid"],
  [23, "traffic-exhausted"],
  [24, "file-unavailable"],
]);
const refusalBody = z.strictObject({ error_code: z.int(), error: z.string().optional() });

async function addRefusal(response: Response) {
  try {
    // The shared JSON reader accepts successful responses only. Reuse its
    // streaming byte limit on this error body after checking the HTTP status.
    const body = new Response(response.body, { headers: response.headers });
    const { error_code } = await readBoundedJson(body, refusalBody, 4096);
    return refusals.get(error_code);
  } catch {
    // Keep the original authorization or uncertain-write handling on parse failure.
    return undefined;
  }
}

export function restrictedLink(link: string | undefined): link is string {
  return !!link && /^https:\/\/real-debrid\.com\/d\/[A-Za-z0-9_-]+$/.test(link);
}

function remoteForm(path: string, status: number, fields?: Record<string, string>) {
  if (!fields) {
    if (
      status === 200 &&
      (path === "user" ||
        path === "torrents?limit=5000" ||
        /^torrents\/info\/[a-zA-Z0-9_-]{1,128}$/.test(path))
    )
      return;
    throw new RealDebridError("unsupported");
  }

  const entries = Object.entries(fields);
  const [field] = entries;
  if (!field || entries.length !== 1) throw new RealDebridError("unsupported");
  const [key, value] = field;
  if (typeof value !== "string") throw new RealDebridError("unsupported");
  if (path === "unrestrict/link" && status === 200 && key === "link" && restrictedLink(value))
    return new URLSearchParams([field, ["remote", "1"]]);
  if (
    path === "torrents/addMagnet" &&
    status === 201 &&
    key === "magnet" &&
    /^magnet:\?xt=urn:btih:[a-f0-9]{40}$/.test(value)
  )
    return new URLSearchParams([field]);
  if (
    /^torrents\/selectFiles\/[a-zA-Z0-9_-]{1,128}$/.test(path) &&
    status === 204 &&
    key === "files" &&
    /^[1-9]\d{0,15}$/.test(value) &&
    Number.isSafeInteger(Number(value))
  )
    return new URLSearchParams([field]);
  throw new RealDebridError("unsupported");
}

export function supportsRealDebrid() {
  return (
    typeof window !== "undefined" &&
    typeof window.isSecureContext === "boolean" &&
    window.isSecureContext &&
    secureCinemaLocation(window.location)
  );
}
export async function authorize(token: string, signal: AbortSignal, mode: "browser" | "remote") {
  const remote = mode === "remote";
  if (remote ? typeof window !== "undefined" : !supportsRealDebrid())
    throw new RealDebridError("unsupported");
  if (!/^[A-Za-z0-9._~-]{1,256}$/.test(token)) throw new RealDebridError("authorization");
  const connection = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expires = Date.now() + 7200000;
  let retry = 0;
  function disconnect() {
    token = "";
    clearTimeout(timer);
    connection.abort();
  }
  function api<T>(
    operation: AbortSignal,
    path: string,
    schema: z.ZodType<T>,
    fields?: Record<string, string>,
    status = 200,
  ) {
    if (Date.now() >= expires) disconnect();
    check(connection.signal);
    if (Date.now() < retry) throw new RealDebridError("rate-limit");
    const options: RequestInit = { headers: { Authorization: "Bearer " + token } };
    const body = remote ? remoteForm(path, status, fields) : fields && new URLSearchParams(fields);
    if (body) {
      options.method = "POST";
      options.body = body;
    }
    return request(
      root + path,
      AbortSignal.any([connection.signal, operation]),
      options,
      async (response, signal) => {
        if (
          remote &&
          path === "torrents/addMagnet" &&
          response.status >= 400 &&
          response.status !== 401 &&
          response.status !== 429
        ) {
          const refusal = await addRefusal(response);
          // An unclassified 403 must still disconnect if the body read was interrupted.
          if (refusal || response.status !== 403) check(signal);
          if (refusal) throw new RealDebridError(refusal);
        }
        if (response.status === 401 || response.status === 403) {
          disconnect();
          throw new RealDebridError("authorization");
        }
        if (response.status === 429) {
          retry = retryAt(response.headers.get("Retry-After"));
          throw new RealDebridError("rate-limit");
        }
        if (response.status === 204 && path.startsWith("torrents?"))
          return { data: schema.parse([]), total: "0" };
        if (response.status !== status) throw new RealDebridError("unavailable");
        const data =
          status === 204 ? schema.parse(null) : await readBoundedJson(response, schema, 2_000_000);
        return { data, total: response.headers.get("X-Total-Count") };
      },
    );
  }
  try {
    const { data } = await api(signal, "user", profile);
    if (data.type !== "premium" || data.premium <= 0) throw new RealDebridError("authorization");
    expires = Math.min(expires, Date.now() + 1000 * data.premium);
    timer = setTimeout(disconnect, expires - Date.now());
    if (remote) timer.unref();
    return { api, disconnect, signal: connection.signal, remote };
  } catch (error) {
    disconnect();
    throw error;
  }
}

export type Api = Awaited<ReturnType<typeof authorize>>["api"];
