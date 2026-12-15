// A deterministic scoring fixture. Each edition has one slot. All identifiers are fictional.
export function syntheticTrial() {
  const day = 86400000;
  const asOf = 1200 * day;
  const outcomes = [];
  const pairs = [];
  for (let i = 0; i < 24; i++) {
    const at = (1 + i * 45) * day;
    const pair = [];
    for (const assigned of ["local", "claude"] as const) {
      const local = assigned === "local";
      const id = 900001 + 2 * i + Number(!local);
      const fallback = !local && i % 5 === 0;
      const view = {
        id,
        tmdbId: id,
        at,
        position: 1,
        lead: true,
        foreground: true,
        priorWatches: 0,
        kind: "action",
      };
      const visible = local || i !== 23;
      pair.push({
        issue: id,
        publishedAt: at - 1,
        assigned,
        served: fallback ? "local" : assigned,
        fallback: fallback ? "unavailable" : null,
        views: visible ? [view] : [],
      });
      // One incomplete pair, one with an unexposed arm. Neither is a measured loss.
      if (!visible || (local && i === 22)) continue;
      const episode = (n: number) => ({
        at: at + n * day,
        source: "manual",
        action: "episode",
        seasonNumber: 1,
        episodeNumber: n,
        undone: false,
        priorWatches: n - 1,
      });
      const started = i % 4 !== (local ? 0 : 3);
      const continued = started && i % 3 === (local ? 0 : 2);
      outcomes.push({
        tmdbId: id,
        // One starter has reached day 14 but still lacks day 30.
        followedThrough: i === 21 && !local ? at + 29 * day : asOf,
        start: started ? episode(1) : null,
        continuation: continued ? episode(2) : null,
        addedAt: null,
        dismissedAt: null,
        earlyDropAt: null,
      });
    }
    pairs.push(pair);
  }
  return { version: 1, source: "synthetic", asOf, pairs, outcomes };
}
