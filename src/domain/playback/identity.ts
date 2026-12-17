import type { PlaybackTarget } from "../../lib/cinema";
import type { SearchReason } from "./diagnostics";
import { isPlaybackFile } from "./media";

// Compare only catalog-verified names and episode coordinates. A filename
// alone can never establish a series or episode identity.
function normalized(name: string) {
  return name
    .toLowerCase()
    .replace(/[. _()[\]-]+/gu, " ")
    .trim();
}

const metadata =
  /^(?:480p|720p|1080p|2160p|web|dl|webdl|webrip|bluray|h264|x264|avc|aac|vp9|opus|av1)$/u;

// An exact episode title can replace the year, but metadata, numbering
// and generic labels cannot supply that missing identity evidence.
const ambiguous =
  /^(?:pilot|untitled|unknown|episode\d*|ep\d*|season\d*|part\d*|cour\d*|specials?|extras?|samples?|trailers?|ova|s\d+(?:e\d+)*|e\d+|\d+x\d+)$/u;

// Only strip a complete, known release tail after the episode title.
// Loose tokens like "2", "0" or a group name could hide another episode.
const releaseTail =
  /\.1080p\.CR\.WEB-DL\.(?:(?:DUAL|JPN)\.AAC2\.0\.H\.264\.MSubs-ToonsHub|(?:DUAL\.)?AAC2\.0\.H\.264-VARYG|DDP2\.0\.H\.264-TRB)$/iu;

function titleDecision(
  words: string[],
  episodeTitle: string | undefined,
  exact: boolean,
): SearchReason {
  if (!episodeTitle) return "title";
  const title = normalized(episodeTitle);
  const expected = title.split(" ");
  if (
    (title.match(/\p{L}/gu)?.length ?? 0) < 4 ||
    expected.some((word) => ambiguous.test(word) || metadata.test(word))
  )
    return "ambiguous";
  if (!expected.every((word, index) => word === words[index])) return "title";
  const rest = words.slice(expected.length);
  return rest.length && (exact || !rest.every((word) => metadata.test(word)))
    ? "metadata"
    : "accepted";
}

interface Series {
  names: string[];
  year: string;
  episodeTitle?: string;
}

export function episodeDecision(
  filename: string,
  series: Series,
  target: PlaybackTarget,
): SearchReason {
  if (
    filename.length > 255 ||
    filename.includes("..") ||
    !/^[\p{L}\p{M}\p{N}. _()[\]-]+$/u.test(filename)
  )
    return "unsafe";
  if (!isPlaybackFile(filename)) return "unsupported";
  const raw = filename.slice(0, filename.lastIndexOf("."));
  // Check before normalization turns a range separator into a space.
  if (/s\d+e\d+\s*-\s*e?\d+(?![\p{L}\p{N}])/iu.test(raw)) return "ambiguous";
  const body = raw.replace(releaseTail, "");
  const stem = normalized(body);
  let reason: SearchReason = "series";
  for (const name of series.names) {
    const prefix = normalized(name) + " ";
    if (!stem.startsWith(prefix)) continue;
    if (reason === "series") reason = "coordinates";
    const parts = stem.slice(prefix.length).split(" ");
    const dated = parts[0] === series.year;
    const [code, ...extra] = dated ? parts.slice(1) : parts;
    const match = /^s(\d{1,3})e(\d{1,4})$/u.exec(code ?? "");
    if (!match || Number(match[1]) !== target.season || Number(match[2]) !== target.episode)
      continue;
    if (body === raw && dated && extra.every((tag) => metadata.test(tag))) return "accepted";
    // The literal suffix normalizes to two words. A bare IA tag cannot qualify.
    if (/[. _()[\]-]x264-ia$/iu.test(raw)) extra.splice(-2);
    reason = titleDecision(extra, series.episodeTitle, body !== raw);
    if (reason === "accepted") break;
  }
  return reason;
}

export function matchesEpisode(filename: string, series: Series, target: PlaybackTarget) {
  return episodeDecision(filename, series, target) === "accepted";
}
