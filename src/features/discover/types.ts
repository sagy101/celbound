import type { Theme } from "./themes";
export interface DiscoverCard {
  id: number;
  tmdbId: number;
  title: string;
  poster: string | null;
  banner: string | null;
  trailer: string | null;
  genres: string[];
  themes?: Theme[];
  localFill?: true;
  categoryEligible?: boolean;
  services: string[];
  nudity?: true;
  premiere: string | null;
  score: number | null;
  ratingKey?: string;
  archiveIssue?: string;
  archiveInteractions?: boolean;
  why: string;
  source?: { tmdbId: number; title: string; ambiguous?: true };
  wildcard: boolean;
  contrast?: { familiar: string; different: string };
  inLibrary: boolean;
}
export type Ranking = "local" | "shorter" | "unavailable" | "claude";
export interface DiscoverData {
  ranking?: Ranking;
  researchPublication?: string;
  researchInteractions?: boolean;
  season: string;
  nextSeason: string;
  sequels: DiscoverCard[];
  picks: DiscoverCard[];
  categoryPicks?: DiscoverCard[];
  upcoming: DiscoverCard[];
}
