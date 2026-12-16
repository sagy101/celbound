import { afterEach, expect, it, vi } from "vitest";
import { anthropicComparison, ComparisonError } from "../../../../scripts/anthropic-comparison";
import { RankingError, rankingBody, requestRanking } from "../../../integrations/anthropic/client";
import { requestFor } from "./budget";

const input = {
  preferences: [],
  candidates: [{ slot: 1, traits: ["Sea"], quality: 80, recommended: false }],
};
const reply = { stop_reason: "end_turn", content: [{ type: "text", text: '{"order":[1]}' }] };
const url = "https://api.anthropic.com/v1/messages";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("sends the exact runtime, count and generation bodies with independent credentials and deadlines", async () => {
  const respond: typeof fetch = (target) =>
    Promise.resolve(Response.json(target === url ? reply : { input_tokens: 10 }));
  const runtime = vi.fn(respond);
  vi.stubGlobal("fetch", runtime);
  const trial = vi.fn(respond);
  const { provider } = anthropicComparison("trial", trial);
  const runtimeSignal = new AbortController().signal;
  const countSignal = new AbortController().signal;
  const timeouts = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValueOnce(runtimeSignal)
    .mockReturnValueOnce(countSignal);
  const signal = new AbortController().signal;
  const request = requestFor(input, "adaptiveMedium");
  const { model, system, messages, thinking, output_config } = request;

  expect(await requestRanking("runtime", input)).toEqual([1]);
  expect(await provider.count(request)).toBe(74);
  expect(await provider.generate(request, signal)).toEqual(reply);

  const post = (key: string, body: object, signal: AbortSignal) => ({
    method: "POST",
    redirect: "error",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2026-10-21",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });
  expect(timeouts.mock.calls).toEqual([[6000], [6000]]);
  expect(runtime.mock.calls).toEqual([[url, post("runtime", rankingBody(input), runtimeSignal)]]);
  expect(trial.mock.calls).toEqual([
    [
      url + "/count_tokens",
      post("trial", { model, system, messages, thinking, output_config }, countSignal),
    ],
    [url, post("trial", request, signal)],
  ]);
  expect(runtime.mock.calls[0]?.[1]?.signal).toBe(runtimeSignal);
  expect(trial.mock.calls[0]?.[1]?.signal).toBe(countSignal);
  expect(trial.mock.calls[1]?.[1]?.signal).toBe(signal);
});

it("keeps HTTP errors and unusable responses local to each caller", async () => {
  const send = vi.fn<typeof fetch>(() => Promise.resolve(new Response("unread", { status: 429 })));
  vi.stubGlobal("fetch", send);
  const { provider, measurements } = anthropicComparison("trial", send);
  const request = requestFor(input, "deployed");
  const signal = new AbortController().signal;
  await expect(requestRanking("runtime", input)).rejects.toStrictEqual(
    new RankingError("HTTP 429"),
  );
  await expect(provider.count(request)).rejects.toStrictEqual(
    new ComparisonError("messages/count_tokens HTTP 429"),
  );
  await expect(provider.generate(request, signal)).rejects.toStrictEqual(
    new ComparisonError("messages HTTP 429"),
  );

  send.mockImplementation(() => Promise.resolve(new Response("invalid")));
  await expect(requestRanking("runtime", input)).rejects.toStrictEqual(
    new RankingError("Invalid model response"),
  );
  expect(await provider.generate(request, signal)).toEqual({});
  expect(measurements.map((sample) => sample.uncertain)).toEqual([true, true]);
});
