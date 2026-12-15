import { expect, it, vi } from "vitest";
import { sharedRead } from "./shared-read";

it("shares an in-flight lookup for the same key only and forgets settled requests", async () => {
  const read = vi.fn((id: number) => Promise.resolve(id));
  const lookup = sharedRead(read);
  const first = lookup(7);
  const second = lookup(7);
  const different = lookup(8);
  expect(await Promise.all([first, second, different])).toEqual([7, 7, 8]);
  expect(read.mock.calls).toEqual([[7], [8]]);
  expect(await lookup(7)).toBe(7);
  expect(read).toHaveBeenCalledTimes(3);
});

it("leaves failures visible and accepts an explicit retry", async () => {
  const read = vi
    .fn<(country: string) => Promise<string>>()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue("available");
  const lookup = sharedRead(read);
  await expect(lookup("JP")).rejects.toThrow("offline");
  expect(await lookup("JP")).toBe("available");
});

it("shares requests only within the same show and season", async () => {
  const read = vi.fn((key: { id: number; season: number }) => Promise.resolve(key.season));
  const lookup = sharedRead(read);
  await Promise.all([
    lookup({ id: 1, season: 2 }),
    lookup({ id: 1, season: 2 }),
    lookup({ id: 1, season: 3 }),
    lookup({ id: 2, season: 2 }),
  ]);
  expect(read.mock.calls).toHaveLength(3);
});
