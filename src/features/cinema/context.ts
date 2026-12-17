import { createContext, useContext } from "react";
import type { PlaybackTarget, PlaybackPosition, PlaybackPreferences } from "../../lib/cinema";

export interface EpisodePlayback {
  ready: boolean;
  progress?: PlaybackPosition;
  tracks?: PlaybackPreferences;
}
export interface CinemaAccess {
  remote?: boolean;
  status: "setup" | "connected";
  erase?: () => Promise<void>;
  sample?: (trigger: HTMLElement) => void;
  episode: (target: PlaybackTarget) => EpisodePlayback | null;
  open: (target: PlaybackTarget, trigger: HTMLElement) => void;
  connect: (token: string, remember?: boolean) => Promise<void>;
  connectSaved?: () => Promise<void>;
  hasSaved?: () => Promise<boolean>;
  forget?: () => Promise<void>;
  disconnect: () => Promise<void>;
  preferences: PlaybackPreferences;
  save: (next: PlaybackPreferences) => Promise<boolean>;
  override: (target: PlaybackTarget, next: PlaybackPreferences) => void;
}
export const CinemaContext = createContext<CinemaAccess | null>(null);
export function useCinema() {
  return useContext(CinemaContext);
}
