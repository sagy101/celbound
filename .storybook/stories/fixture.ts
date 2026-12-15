import type { ReadyEpisode } from "../../src/ui/episodes";
import stillUrl from "./sketch-still.png";

export const current: ReadyEpisode = {
  id: "1",
  show: "Night train",
  title: "The last departure",
  season: 1,
  episode: 5,
  stock: "pulp",
  airDate: "Fri 12 Jun",
  stillUrl,
  watched: 4,
  total: 12,
  ready: 3,
};
export const longTitle = "The evening train continues beyond the last station on the mountain line";
export const queue: ReadyEpisode[] = [
  current,
  {
    ...current,
    id: "2",
    show: "After the rain",
    title: "On the other side",
    stock: "pink",
    stillUrl: null,
  },
  {
    ...current,
    id: "3",
    show: "The ninth district",
    title: "City lights",
    stock: "cyan",
    season: 2,
    episode: 9,
  },
  {
    ...current,
    id: "4",
    show: "Waystation",
    title: "Return ticket",
    stock: "canary",
    episode: 101,
  },
];
