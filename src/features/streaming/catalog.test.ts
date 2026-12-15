import { afterEach, expect, it, vi } from "vitest";
import { servicesFor, supportedCountries } from "./catalog";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function serve(body: object, status = 200) {
  vi.stubEnv("TMDB_API_TOKEN", "fixture-token");
  const transport = vi.fn((url: URL, init: RequestInit) => {
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer fixture-token");
    expect(url.origin).toBe("https://api.themoviedb.org");
    return Promise.resolve(Response.json(body, { status }));
  });
  vi.stubGlobal("fetch", transport);
  return transport;
}

it("reads the supported markets independently of a title or the service catalog", async () => {
  const transport = serve({
    results: ["US", "IL", "JP", "IL"].map((iso_3166_1) => ({ iso_3166_1 })),
  });
  expect(await supportedCountries()).toEqual(["IL", "JP", "US"]);
  expect(transport.mock.calls.map(([url]) => url.pathname + url.search)).toEqual([
    "/3/watch/providers/regions",
  ]);
});

it("requests the selected TV market and preserves distinct services and safe logos", async () => {
  const base = { provider_id: 7, provider_name: "Prime Video", logo_path: "/prime-video.jpg" };
  const transport = serve({
    results: [
      base,
      base,
      { ...base, provider_id: 8 },
      {
        provider_id: 9,
        provider_name: "Prime Video Channel",
        logo_path: "https://example.org/logo.jpg",
      },
      { provider_id: 10, provider_name: "Netflix", logo_path: "/../outside.png" },
      { provider_id: 11, provider_name: "Crunchyroll" },
    ],
  });
  const services = await servicesFor("IL");
  expect(transport.mock.calls.map(([url]) => url.pathname + url.search)).toEqual([
    "/3/watch/providers/tv?watch_region=IL",
  ]);
  expect(services.toSorted((a, b) => a.id - b.id)).toEqual([
    { id: 7, name: "Prime Video", logo: "https://image.tmdb.org/t/p/w92/prime-video.jpg" },
    { id: 8, name: "Prime Video", logo: "https://image.tmdb.org/t/p/w92/prime-video.jpg" },
    { id: 9, name: "Prime Video Channel", logo: null },
    { id: 10, name: "Netflix", logo: null },
    { id: 11, name: "Crunchyroll", logo: null },
  ]);
});

it("keeps an empty market empty", async () => {
  const transport = serve({ results: [] });
  expect(await servicesFor("JP")).toEqual([]);
  expect(transport).toHaveBeenCalledOnce();
});

it("does not mistake a provider failure for no listings", async () => {
  serve({}, 503);
  await expect(servicesFor("JP")).rejects.toThrow(/503/);
});

it("rejects malformed provider identities", async () => {
  serve({ results: [{ provider_id: 0, provider_name: "Netflix" }] });
  await expect(servicesFor("JP")).rejects.toThrow();
});

it("rejects malformed market identifiers", async () => {
  serve({ results: [{ iso_3166_1: "UKR" }] });
  await expect(supportedCountries()).rejects.toThrow();
});

it("keeps invalid country arguments out of the provider request", async () => {
  const transport = serve({ results: [] });
  await expect(servicesFor("US&watch_region=IL")).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it("does not send an anonymous request when TMDB is unconfigured", async () => {
  const transport = serve({ results: [] });
  vi.stubEnv("TMDB_API_TOKEN", "");
  await expect(supportedCountries()).rejects.toThrow("TMDB_API_TOKEN");
  await expect(servicesFor("IL")).rejects.toThrow("TMDB_API_TOKEN");
  expect(transport).not.toHaveBeenCalled();
});
