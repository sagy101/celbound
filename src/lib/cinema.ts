export interface PlaybackTarget {
  showId: number;
  episodeId: number;
  addedAt: string;
  season: number;
  episode: number;
  intent: "queue" | "episode";
}
export interface LaunchTarget extends PlaybackTarget {
  changedAt: string | null;
  undoRevision: string | null;
}
export interface PlaybackPreferences {
  audio: string;
  subtitles: string;
}
export type Completion = "measured" | "estimated";
export type EvidenceMode = "ranges" | "position";
export interface PlaybackSample {
  event: "start" | "resume" | "checkpoint" | "pause" | "seek" | "stop" | "end" | "tracks" | "stall";
  position: number;
  duration: number;
  intervals?: [number, number][];
}
export interface PlaybackCheckpoint extends PlaybackSample {
  session: string;
  sequence: number;
}
export interface PlaybackPosition {
  position: number;
  duration: number;
}
export interface VideoCandidate {
  hash: string;
  fileIndex: number;
  filename: string;
  bytes: number | null;
  seeders: number | null;
  observedAt: number | null;
  // Undated index hint for explicit preparation only.
  reportedSeeders?: number;
}
export interface PlaybackMedia {
  bytes: number;
  url: string;
  cut: string;
}
