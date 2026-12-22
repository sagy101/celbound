import { z } from "zod";

export const releasesUrl = "https://github.com/sagy101/celbound/releases";
export const updateRequest = z.strictObject({
  channel: z.enum(["stable", "rc"]),
  mode: z.enum(["manual", "daily"]),
});
export type UpdateChannel = z.infer<typeof updateRequest>["channel"];

interface Release {
  tag: string;
  notes: string;
}

export interface UpdateResult {
  current: string;
  status: "unknown" | "unavailable" | "current" | "available";
  release: (Release & { url: string }) | null;
}

// Only canonical public tags. A stable version follows every RC of its own line.
function parseTag(tag: string) {
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.([1-9]\d*))?$/.exec(tag);
  if (!match) return null;
  const [, major, minor, patch, rc] = match;
  const parts = {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    rc: Number(rc ?? 0),
  };
  return Object.values(parts).every(Number.isSafeInteger) ? parts : null;
}

export function isRelease(version: string) {
  return parseTag(version) !== null;
}

export function defaultChannel(version: string): UpdateChannel {
  return parseTag(version)?.rc ? "rc" : "stable";
}

type Version = NonNullable<ReturnType<typeof parseTag>>;
function compare(a: Version, b: Version) {
  return (
    a.major - b.major ||
    a.minor - b.minor ||
    a.patch - b.patch ||
    (a.rc && b.rc ? a.rc - b.rc : b.rc - a.rc)
  );
}

export function latestRelease(current: string, channel: UpdateChannel, releases: Release[]) {
  let highest = parseTag(current);
  if (!highest) return null;
  let latest: Release | null = null;
  for (const release of releases) {
    const version = parseTag(release.tag);
    if (!version || (version.rc && channel === "stable") || compare(version, highest) <= 0)
      continue;
    latest = release;
    highest = version;
  }
  return latest && { ...latest, url: releasesUrl + "/tag/" + latest.tag };
}
