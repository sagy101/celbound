import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { locateCountry } from "./location";

const data = new Map<string, string>();
const request = vi.fn();
const send = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
  });
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: request } });
  vi.stubGlobal("fetch", send);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  data.clear();
});

function position(latitude: number, longitude: number, accuracy = 20) {
  const coords = { latitude, longitude, accuracy };
  request.mockImplementationOnce((success: (position: { coords: typeof coords }) => void) => {
    success({ coords });
  });
}

it.each([
  [40.68, -74.05, "US"],
  [32.08, 34.78, "IL"],
  [48.86, 2.35, "FR"],
  [22.31, 114.17, "HK"],
  [18.23, -66.09, "PR"],
])("resolves %s, %s locally to %s without publishing a pending choice", async (lat, lon, code) => {
  position(lat, lon);
  await expect(locateCountry()).resolves.toBe(code);
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    expect.any(Function),
    expect.any(Function),
    expect.objectContaining({
      maximumAge: 0,
      timeout: 12_000,
    }),
  );
  expect(send).not.toHaveBeenCalled();
  expect(data.size).toBe(0);
});

it.each([
  [49.001, -113, 10], // Just north of the US/Canada boundary
  [49.13, -113, 20_000], // Only the reported uncertainty crosses the boundary
  [0, 0, 20], // Open water
  [42.66, 21.15, 20], // User-assigned code
  [91, 20, 20],
  [32, 181, 20],
  [48.86, 2.35, NaN],
  [48.86, 2.35, -1],
])(
  "offers a manual choice for uncertain or invalid position %s, %s ± %s",
  async (lat, lon, accuracy) => {
    position(lat, lon, accuracy);
    await expect(locateCountry()).rejects.toThrow(/choose.*country/i);
    expect(data.size).toBe(0);
  },
);

it.each([
  [1, /denied/i],
  [2, /unavailable/i],
  [3, /timed out/i],
] as const)(
  "explains position failure %s without exposing the provider message",
  async (code, message) => {
    request.mockImplementationOnce(
      (_: PositionCallback, fail: (reason: { code: number; message: string }) => void) => {
        fail({ code, message: "sensitive coordinates" });
      },
    );
    const attempt = locateCountry();
    await expect(attempt).rejects.toThrow(message);
    await expect(attempt).rejects.not.toThrow("sensitive");
  },
);

it("supports a manual choice even when browser location is unavailable or blocked", async () => {
  vi.stubGlobal("navigator", {});
  await expect(locateCountry()).rejects.toThrow(/choose.*country/i);
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: request } });
  request.mockImplementationOnce(() => {
    throw new Error("sensitive coordinates");
  });
  await expect(locateCountry()).rejects.toThrow(/unavailable/i);
});
