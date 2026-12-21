import type { Shortcut } from "../../lib/shortcut";
import type { ReportDirectory } from "../streaming/directory-observation";
import type { EpisodeChoice } from "../streaming/episode-request";
import { createContext, useContext } from "react";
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
