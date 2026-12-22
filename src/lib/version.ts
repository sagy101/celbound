import pkg from "../../package.json";

type Env = Readonly<Record<string, string | undefined>>;

// Keep in sync with the public source tag when preparing a release.
const releaseTag = "v1.0.0-rc.10";

export function getAppVersion(env: Env = process.env): string {
  if (env.APP_VERSION) return env.APP_VERSION;
  return env.NODE_ENV === "production" ? releaseTag : pkg.version;
}
