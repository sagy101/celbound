import type { Shortcut } from "../../lib/shortcut";
import type { ReportDirectory } from "../streaming/directory-observation";
import type { EpisodeChoice } from "../streaming/episode-request";
import { createContext, useContext, useReducer } from "react";
import type { ViewingTarget } from "../streaming/viewing-target";
import type { Listings } from "../streaming/listings";
interface Viewing {
  readTarget?: (
    id: number,
    season?: number,
    choice?: EpisodeChoice,
    authorize?: (grant: string | null, activeForMs: number) => void,
  ) => Promise<ViewingTarget | null>;
  reportDirectory?: ReportDirectory;
  loadSeason?: (scope: { id: number; season: number }) => Promise<Listings>;
  issueDate?: string;
  country: string | null;
  resolveSeries?: (id: number) => Promise<Partial<Record<number, string>>>;
  services: number[];
  shortcuts?: Shortcut[] | undefined;
  autoLookup?: boolean | undefined;
  hasShortcuts?: boolean | undefined;
  shortcutRevision?: number;
  shortcutsLoading?: boolean;
  openSettings: () => void;
  setDirectoryOpen?: (open: boolean) => void;
  loading: boolean;
  error: boolean;
}
export const ViewingContext = createContext<Viewing>({
  country: null,
  services: [],
  openSettings: () => {
    throw Error("Missing viewing settings provider");
  },
  loading: false,
  error: false,
});
export function useViewing() {
  return useContext(ViewingContext);
}

export function useDirectoryActivity() {
  // Each directory holds one registration through its exit animation. A new
  // directory can already be open when the previous one finishes closing.
  const [count, register] = useReducer(
    (total: number, opened: boolean) => total + (opened ? 1 : -1),
    0,
  );
  return [count > 0, register] as const;
}
