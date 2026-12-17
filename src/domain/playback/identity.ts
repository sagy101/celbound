import type { PlaybackTarget } from "../../lib/cinema";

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

function matchesTitle(words: string[], episodeTitle: string | undefined) {
  if (!episodeTitle) return false;
  const title = normalized(episodeTitle);
  if ((title.match(/\p{L}/gu)?.length ?? 0) < 4) return false;
  const expected = title.split(" ");
  return (
    expected.every(
      (word, index) => word === words[index] && !ambiguous.test(word) && !metadata.test(word),
    ) && words.slice(expected.length).every((word) => metadata.test(word))
  );
}

export function matchesEpisode(
  filename: string,
  series: { names: string[]; year: string; episodeTitle?: string },
  target: PlaybackTarget,
) {
  if (
    filename.length > 255 ||
    filename.includes("..") ||
    !/^[\p{L}\p{M}\p{N}. _()[\]-]+\.(?:mp4|webm)$/iu.test(filename)
  )
    return false;
  const raw = filename.slice(0, filename.lastIndexOf("."));
  // Check before normalization turns a range separator into a space.
  if (/s\d+e\d+\s*-\s*e?\d+(?![\p{L}\p{N}])/iu.test(raw)) return false;
  const stem = normalized(raw);
  return series.names.some((name) => {
    const prefix = normalized(name) + " ";
    if (!stem.startsWith(prefix)) return false;
    const parts = stem.slice(prefix.length).split(" ");
    const dated = parts[0] === series.year;
    const [code, ...extra] = dated ? parts.slice(1) : parts;
    const match = /^s(\d{1,3})e(\d{1,4})$/u.exec(code ?? "");
    if (!match || Number(match[1]) !== target.season || Number(match[2]) !== target.episode)
      return false;
    if (dated && extra.every((tag) => metadata.test(tag))) return true;

    // Normalization splits the literal release suffix into two words.
    // Never allow a standalone IA token or an arbitrary group name.
    if (/[. _()[\]-]x264-ia$/iu.test(raw)) extra.splice(-2);
    return matchesTitle(extra, series.episodeTitle);
  });
}
