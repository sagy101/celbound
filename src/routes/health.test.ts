import { describe, expect, it } from "vitest";
import { getAppVersion } from "../lib/version";
import { getHealth, Route } from "./health";

describe("/health route", () => {
  it("GET returns JSON status ok with the app version", async () => {
    const res = getHealth();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ status: "ok", version: getAppVersion() });
  });

  it("is registered as the GET handler of /health", () => {
    const handlers = Route.options.server?.handlers;
    expect(handlers).toEqual({ GET: getHealth });
  });
});
