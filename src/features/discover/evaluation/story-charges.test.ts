import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { runStoryPilot } from "../../../../scripts/paid-comparison";
import { verifyStories } from "./story-results";

type Event = "timeout" | "transport" | "missing" | "valid" | "invalid";

async function capture(
  failure: (attempt: number) => Event,
  countTokens = (request: number) => 500 + 7 * request,
  input = 500,
) {
  const root = mkdtempSync(join(tmpdir(), "story-charges-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const out = join(root, "private");
  let counts = 0;
  let attempts = 0;
  const args = ["--stories-pilot", "--out", out, "--max-usd", "0.10"];
  const report = await runStoryPilot(args, "fictional", (url) => {
    // Each request's repetitions share one reservation.
    if (url === "https://api.anthropic.com/v1/messages/count_tokens")
      return Promise.resolve(Response.json({ input_tokens: countTokens(++counts) }));
    const event = failure(attempts++);
    if (event === "timeout") throw new DOMException("test", "TimeoutError");
    if (event === "transport") throw new TypeError("test");
    const text = event === "invalid" ? "{}" : '{"order":[1,2]}';
    return Promise.resolve(
      Response.json({
        model: "claude-haiku-5-5",
        usage: event === "missing" ? null : { input_tokens: input, output_tokens: 15 },
        stop_reason: "end_turn",
        content: [{ type: "text", text }],
      }),
    );
  });
  const read = (name: string) =>
    z
      .union([z.array(z.json()), z.record(z.string(), z.json())])
      .parse(JSON.parse(readFileSync(join(out, name + ".json"), "utf8")));
  const ledger = read("reservation");
  const votes = read("recording");
  return (delta = 0) =>
    verifyStories(ledger, votes, { ...report, chargedNanoUsd: report.chargedNanoUsd + delta });
}

it.each(["timeout", "transport", "missing"] as const)(
  "checks the exact retained half when each story request has one %s",
  async (event) => {
    // In each set of sixteen, the first eight cover both directions of all four variants.
    const replay = await capture((index) => (index % 16 < 8 ? event : "valid"));
    expect(replay().attempts).toBe(112);
    expect(() => replay(-100)).toThrow();
    expect(() => replay(100)).toThrow();
  },
);

it("allows unequal retained shares and both kinds of invalid reply", async () => {
  const replay = await capture((index) => {
    if (index < 16) return "timeout";
    if (index === 16) return "invalid";
    if (index === 30) return "missing";
    return "valid";
  });
  expect(replay()).toMatchObject({ attempts: 112, timeouts: 16, invalid: 2 });
});

it("retains at least the minimum charge for each second timeout", async () => {
  // The first four contrasts lost both draws, the last three lost one each.
  const replay = await capture((i) => (i < 64 || i % 16 < 8 ? "timeout" : "valid"));
  expect(replay().timeouts).toBe(88);
  // Half of the reservation plus 32 minimum holds must remain.
  expect(() => replay(-3_000_000)).toThrow();
});

it("leaves the minimum reservation for both draws of each unaffected request", async () => {
  const replay = await capture((i) => (i >= 64 && i % 16 < 8 ? "timeout" : "valid"));
  expect(replay().timeouts).toBe(24);
  expect(() => replay(2_200_000)).toThrow();
});

it("rejects half a token pair when only entire request pairs lost usage", async () => {
  const replay = await capture((i) => (i < 16 ? "transport" : "valid"));
  expect(replay().transport).toBe(16);
  expect(() => replay(100)).toThrow();
  expect(() => replay(-100)).toThrow();
});

it("allows an odd token charge when two invalid siblings can have different billing", async () => {
  // Rotation puts the same forward request first and last in this contrast.
  const replay = await capture((i) => {
    if (i === 0) return "missing";
    if (i === 15) return "invalid";
    return "valid";
  });
  expect(replay().invalid).toBe(2);
});

it.each([false, true])(
  "caps the contribution of a single fully lost or fully known pair (inverted %s)",
  async (inverse) => {
    // Requests 1 and 2 reserve 84,000 and 52,500 inputs. The rest reserve 65.
    // Draws 0 and 15 share request 1. Draw 1 belongs to request 2.
    const replay = await capture(
      (i) => ([0, 1, 15].includes(i) !== inverse ? "timeout" : "valid"),
      (request) => [80_000, 50_000][request - 1] ?? 1,
      65,
    );
    expect(replay().timeouts).toBe(inverse ? 109 : 3);
    // This adjustment would require more than 100,000 inputs in one request.
    expect(() => replay(inverse ? -4_969_500 : 4_969_500)).toThrow();
  },
);
