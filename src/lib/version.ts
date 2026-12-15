import pkg from "../../package.json";

type Env = Readonly<Record<string, string | undefined>>;

export function getAppVersion(env: Env = process.env): string {
  const fromEnv = env.APP_VERSION;
  return fromEnv === undefined || fromEnv === "" ? pkg.version : fromEnv;
}
