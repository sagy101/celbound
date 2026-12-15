import { z } from "zod";
import { rankingApiVersion } from "../src/integrations/anthropic/client";
import { paddedCount, type Provider } from "../src/features/discover/evaluation/budget";

export class ComparisonError extends Error {}

interface Measurement {
  ms: number;
  truncated: boolean;
  input: number;
  output: number;
  uncertain: boolean;
}

const usage = z.object({
  input_tokens: z.int().positive(),
  output_tokens: z.int().nonnegative(),
  cache_creation_input_tokens: z.literal(0).optional(),
  cache_read_input_tokens: z.literal(0).optional(),
});

export function anthropicComparison(key: string, send: typeof fetch) {
  const measurements: Measurement[] = [];
  async function post(
    endpoint: "messages" | "messages/count_tokens",
    body: object,
    signal: AbortSignal,
  ) {
    const response = await send("https://api.anthropic.com/v1/" + endpoint, {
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
    if (!response.ok) throw new ComparisonError(endpoint + " HTTP " + String(response.status));
    return z.record(z.string(), z.json()).parse(await response.json());
  }

  const provider: Provider = {
    async count({ model, system, messages, thinking, output_config }) {
      const reply = await post(
        "messages/count_tokens",
        { model, system, messages, thinking, output_config },
        AbortSignal.timeout(6000),
      );
      const tokens = z.int().positive().max(100000).parse(reply.input_tokens);
      // Counting is an estimate. preflight still rejects a padded count above the pricing tier.
      return paddedCount(tokens);
    },
    async generate(request, signal) {
      const start = performance.now();
      const sample = { ms: 0, truncated: false, input: 0, output: 0, uncertain: true };
      try {
        const reply = await post("messages", request, signal);
        sample.truncated = reply.stop_reason === "max_tokens";
        const observed = usage.safeParse(reply.usage);
        if (observed.success && reply.model === request.model) {
          sample.uncertain = false;
          sample.input = observed.data.input_tokens;
          sample.output = observed.data.output_tokens;
        }
        return reply;
      } catch (error) {
        // Unusable replies follow capture's invalid-draw path and retain the full reservation.
        if (error instanceof SyntaxError || error instanceof z.ZodError) return {};
        throw error;
      } finally {
        sample.ms = Math.round(performance.now() - start);
        measurements.push(sample);
      }
    },
  };
  return { provider, measurements };
}

export function summarizeMeasurements(samples: Measurement[]) {
  const sorted = samples.map((s) => s.ms).sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  return {
    uncertain: samples.filter((s) => s.uncertain).length,
    inputTokens: samples.reduce((n, s) => n + s.input, 0),
    outputTokens: samples.reduce((n, s) => n + s.output, 0),
    truncated: samples.filter((s) => s.truncated).length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
  };
}
