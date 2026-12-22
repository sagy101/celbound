import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import winter from "../../../tests/fixtures/discover/winter.json";
import idMap from "../../../tests/fixtures/discover/id-map.json";
import { clock } from "./measurement/measurement-fixture";
import { dismissPick, getDiscover } from "./server";
import { dismissedIds, saveProfile } from "./state";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("remembers category actions and rechecks a concurrent dismissal without a second model call", async () => {
  clock(1);
  vi.stubEnv("ANILIST_ENABLED", "1");
  vi.stubEnv("Claude_API_KEY", "");
  const sample = winter.data.Page.media[0];
  if (!sample) throw Error("Missing catalog sample");
  const media = [1, 2, 3, 4].map((i) => ({
    ...sample,
    id: 920000 + i,
    genres: i <= 2 ? ["Drama"] : ["Drama", "Ecchi"],
    tags: [],
    averageScore: i <= 2 ? 96 : 70,
  }));
  let calls = 0;
  const send: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    if (req.url.includes("raw.githubusercontent.com")) return Response.json(idMap);
    if (req.url === "https://graphql.anilist.co/") {
      const { variables } = z
        .object({ variables: z.object({ season: z.string() }) })
        .parse(await req.json());
      const current = variables.season === "WINTER";
      return Response.json({
        data: { Page: { media: current ? media : [], pageInfo: { hasNextPage: false } } },
      });
    }
    expect(req.url).toBe("https://api.anthropic.com/v1/messages");
    calls++;
    await dismissPick(920003, 850003);
    return Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify({ order: [2, 1] }) }],
    });
  };
  vi.stubGlobal("fetch", send);
  const first = await getDiscover();
  expect(first.categoryPicks?.map((c) => c.id)).toEqual([920003, 920004]);
  saveProfile(
    [{ key: "discover/add/10", at: Date.now(), features: { "Genre: Drama": 1 }, weight: 1 }],
    Date.now(),
  );
  vi.stubEnv("Claude_API_KEY", "fictional");
  const ranked = await getDiscover();
  expect(calls).toBe(1);
  expect(ranked.ranking).toBe("claude");
  expect(ranked.researchPublication).toBeDefined();
  expect(ranked.picks.map((c) => c.id)).toEqual([920002, 920001]);
  expect(ranked.categoryPicks?.map((c) => c.id)).toEqual([920004]);
  await expect(dismissPick(920004, 850003)).rejects.toThrow(/changed/);
  await dismissPick(920004, 850004);
  expect(dismissedIds()).toEqual(new Set([920003, 920004]));
  expect((await getDiscover()).categoryPicks).toBeUndefined();
});
