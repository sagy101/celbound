import { z } from "zod";
import { plainRankingMessage } from "../anthropic/client";
import { postRanking } from "../anthropic/transport";

// Neither site-controlled strings nor URLs can be sent to the model.
const hint =
  /^type=(?:structured|search|text) role=(?:search|other) path=(?:find|search|other) subject=(?:series|movies|other|general) key=(?:q|s|query|search|keywords?|other)$/;
const choice = z.strictObject({ slot: z.int().positive() });
export async function chooseForm(options: string[], signal: AbortSignal): Promise<number | null> {
  const key = process.env.Claude_API_KEY?.trim();
  if (
    !key ||
    signal.aborted ||
    options.length < 2 ||
    options.length > 6 ||
    !options.every((item) => hint.test(item))
  )
    return null;
  const format = {
    type: "json_schema",
    schema: {
      type: "object",
      properties: { slot: { type: "integer" } },
      required: ["slot"],
      additionalProperties: false,
    },
  };
  try {
    const response = await postRanking(fetch, key, {
      endpoint: "messages",
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      body: {
        model: "claude-haiku-5-5",
        max_tokens: 64,
        thinking: { type: "disabled" },
        output_config: { format, effort: "high" },
        system:
          "Choose the search form for TV series and episodes. Prefer a dedicated series search over generic search. Return its one-based slot. Use 0 when unsure.",
        messages: [
          {
            role: "user",
            content: JSON.stringify(options.map((features, i) => ({ slot: i + 1, features }))),
          },
        ],
      },
    });
    if (!response.ok) return null;
    const { content } = plainRankingMessage.parse(await response.json());
    const { slot } = choice.parse(JSON.parse(content[0].text));
    return slot <= options.length ? slot - 1 : null;
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      error instanceof TypeError ||
      error instanceof DOMException ||
      error instanceof z.ZodError
    )
      return null;
    throw error;
  }
}
