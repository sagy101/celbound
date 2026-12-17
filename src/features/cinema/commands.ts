import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readEnv } from "../../lib/env";
import { cinemaEnabled, localCinema } from "../../lib/cinema-enabled";
import {
  getPlaybackPreferences,
  setPlaybackPreferences,
} from "../settings/playback-preferences.server";
import { playbackPreferencesSchema } from "../settings/playback-preferences";
import { ownerKey } from "./launch.server";
import { choiceSchema, targetSchema } from "./requests";
import { checkpointSchema } from "./checkpoint-contract";
import { erasePlayback, listPositions } from "./checkpoint.server";
import { issueGrant, verifyGrant, revokeGrant } from "./grant.server";
import { currentChoice, openMovie, saveSample, search } from "./flow.server";

const access = createMiddleware().server(({ request, next }) => {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (!cinemaEnabled() || !localCinema(url.hostname) || origin !== url.origin)
    throw Error("Playback unavailable");
  return next({
    context: {
      signal: request.signal,
      tab: request.headers.get("x-cinema-tab") ?? "",
      account: ownerKey(request.headers.get("cookie") ?? "", readEnv().SESSION_SECRET),
    },
  });
});

const scoped = createMiddleware()
  .middleware([access])
  .server(({ context, next }) => {
    const owner = verifyGrant(context.account, context.tab);
    return next({ context: { owner } });
  });

export const playbackAccount = createServerFn({ method: "POST" })
  .middleware([access])
  .handler(({ context }) => ({
    grant: issueGrant(context.account),
    preferences: getPlaybackPreferences(),
    positions: listPositions(),
  }));
export const saveDefaults = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(playbackPreferencesSchema)
  .handler(({ data }) => setPlaybackPreferences(data));
export const searchEpisode = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(targetSchema)
  .handler(({ data, context }) => search(context.owner, data, context.signal));
export const checkChoice = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(choiceSchema)
  .handler(({ data, context }) => currentChoice(context.owner, data));
export const startEpisode = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(z.strictObject({ choice: choiceSchema, bytes: z.int().positive() }))
  .handler(({ data, context }) => openMovie(context.owner, data.choice, data.bytes));
export const recordSample = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(
    z
      .strictObject({
        sample: checkpointSchema,
        tracks: playbackPreferencesSchema.omit({ revision: true }).optional(),
      })
      .refine((input) => (input.sample.event === "tracks") === !!input.tracks),
  )
  .handler(({ data, context }) => saveSample(context.owner, data.sample, data.tracks));
export const closeConnection = createServerFn({ method: "POST" })
  .middleware([access])
  .handler(({ context }) => {
    revokeGrant(context.account, context.tab);
  });
export const deletePositions = createServerFn({ method: "POST" })
  .middleware([scoped])
  .handler(() => {
    erasePlayback();
  });
