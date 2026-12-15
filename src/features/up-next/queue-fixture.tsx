import { useState } from "react";
import { episode, series } from "../show/components/catalog-fixture";
import { makeFeed } from "./feed";
import { Home } from "./Home";

export const shows = [
  series("Night Shift", {
    episodes: [
      episode(7, { watched: true }),
      episode(8, { name: "The Midnight Hour" }),
      episode(9),
    ],
  }),
  series("Signal Lost", { tmdbId: 8, episodes: [episode(152)] }),
];

export function LastEpisode({
  titles = ["Almond", "Basil", "Cinnamon", "Dill"],
  week = true,
  saveHold,
  milestone = "caught-up",
  restoreDelay,
}: {
  saveHold?: Promise<void>;
  milestone?: "caught-up" | "completed";
  restoreDelay?: number;
  titles?: string[];
  week?: boolean;
}) {
  const [seen, setSeen] = useState(false);
  const queue = titles.map((name, i) =>
    series(name, {
      tmdbId: i + 7,
      episodes: [
        episode(i * 10 + 1, { watched: true }),
        episode(i * 10 + 2, { watched: i === 0 && seen, airDate: "2026-12-13" }),
        ...(week ? [episode(i * 10 + 3, { airDate: "2026-12-15" })] : []),
      ],
    }),
  );
  return (
    <Home
      feed={makeFeed(queue, "2026-12-14", week ? "2026-12-01" : null)}
      save={async () => {
        if (saveHold) await saveHold;
        setSeen(true);
        return { undoToken: "saved", milestone };
      }}
      restore={async () => {
        if (restoreDelay) await new Promise((resolve) => setTimeout(resolve, restoreDelay));
        setSeen(false);
        return { restored: 1, skipped: 0 };
      }}
    />
  );
}
