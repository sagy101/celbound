import { createMiddleware, createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { readEnv } from "../../lib/env";
import { cinemaRequestURL } from "../../lib/cinema-enabled";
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
import { remoteConnect, remoteDeliver, remotePrepare, remoteSearch } from "./remote-flow.server";
import { closeRemote } from "./remote-session.server";
import { currentChoice, openMovie, saveSample, search } from "./flow.server";

export const commandContext = createServerOnlyFn((request: Request) => {
  const url = cinemaRequestURL(request);
  const origin = request.headers.get("origin");
  if (request.method !== "POST" || !origin || origin !== url?.origin)
    throw Error("Playback unavailable");
  return {
    signal: request.signal,
    tab: request.headers.get("x-cinema-tab") ?? "",
    account: ownerKey(request.headers.get("cookie") ?? "", readEnv().SESSION_SECRET),
  };
});

const access = createMiddleware().server(({ request, next }) =>
  next({ context: commandContext(request) }),
);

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
export const connectHosted = createServerFn({ method: "POST" })
  .middleware([scoped])
  .handler(({ context }) => remoteConnect(context.owner, context.signal));
export const findHosted = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(targetSchema)
  .handler(({ data, context }) => remoteSearch(context.owner, data, context.signal));
export const prepareHosted = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(choiceSchema)
  .handler(({ data, context }) => remotePrepare(context.owner, data, context.signal));
export const deliverHosted = createServerFn({ method: "POST" })
  .middleware([scoped])
  .validator(choiceSchema)
  .handler(({ data, context }) => remoteDeliver(context.owner, data, context.signal));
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
    closeRemote(revokeGrant(context.account, context.tab));
  });
export const deletePositions = createServerFn({ method: "POST" })
  .middleware([scoped])
  .handler(() => {
    erasePlayback();
  });
