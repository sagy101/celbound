import { expect, it } from "vitest";
import { requestRanking } from "../../integrations/anthropic/client";
import { selectSeason } from "./season-selection";

// Explicit opt-in. This performs one paid call with a synthetic profile and no owner records.
it.skipIf(process.env.LIVE_CLAUDE !== "1")(
  "returns a validated shortlist from the live Claude API",
  async () => {
    const choices = ["Drama", "Comedy", "Sports", "Adventure", "Fantasy", "Horror"].map(
      (genre, i) => ({
        id: 100 + i,
        features: { ["Genre: " + genre]: 1 },
        genres: [genre],
        recommendedBy: null,
        quality: 75,
        popularity: 100,
      }),
    );
    const key = process.env.Claude_API_KEY;
    if (!key) throw Error("The live test requires Claude_API_KEY");
    const result = await selectSeason(
      choices,
      { "Genre: Drama": 3, "Genre: Sports": -1 },
      (input) => requestRanking(key, input),
    );
    expect(result.ranking).toBe("claude");
    expect(result.picks.map((p) => p.id).sort((a, b) => a - b)).toEqual(choices.map((c) => c.id));
    expect(result.picks.filter((p) => p.wildcard)).toHaveLength(1);
  },
  10000,
);
