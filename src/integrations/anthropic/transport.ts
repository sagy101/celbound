import type { JSONType } from "zod";

export const rankingApiVersion = "2026-10-21";

export interface RankingPost {
  endpoint: "messages" | "messages/count_tokens";
  body: Record<string, JSONType>;
  signal: AbortSignal;
}

export function postRanking(
  send: typeof fetch,
  key: string,
  { endpoint, body, signal }: RankingPost,
) {
  return send("https://api.anthropic.com/v1/" + endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      "x-api-key": key,
      "anthropic-version": rankingApiVersion,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });
}
