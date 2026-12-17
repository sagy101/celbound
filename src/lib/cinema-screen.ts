export const screenPath = "/cinema-screen";

export async function checkScreenPolicy(signal: AbortSignal) {
  const response = await fetch(screenPath, {
    method: "HEAD",
    signal,
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    credentials: "same-origin",
  });
  if (
    response.status !== 200 ||
    response.headers.get("cross-origin-embedder-policy") !== "credentialless" ||
    response.headers.get("referrer-policy") !== "no-referrer"
  )
    throw new Error("Missing screen policy");
}
