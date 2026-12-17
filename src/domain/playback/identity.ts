import type { PlaybackTarget } from "../../lib/cinema";

// Require the release year even when the title looks unique. A filename can
// contradict a verified catalog identity, but it can never establish one.
function normalized(name: string) {
  return name
    .toLowerCase()
    .replace(/[. _()[\]-]+/gu, " ")
    .trim();
}

const metadata =
  /^(?:480p|720p|1080p|2160p|web|dl|webdl|webrip|bluray|h264|x264|avc|aac|vp9|opus|av1)$/u;

export function matchesEpisode(
  filename: string,
  series: { names: string[]; year: string },
  target: PlaybackTarget,
) {
  if (
    filename.length > 255 ||
    filename.includes("..") ||
    !/^[\p{L}\p{M}\p{N}. _()[\]-]+\.(?:mp4|webm)$/iu.test(filename)
  )
    return false;
  const stem = normalized(filename.slice(0, filename.lastIndexOf(".")));
  return series.names.some((name) => {
    const prefix = normalized(name) + " " + series.year + " ";
    if (!stem.startsWith(prefix)) return false;
    const [code, ...extra] = stem.slice(prefix.length).split(" ");
    const match = /^s(\d{1,3})e(\d{1,4})$/u.exec(code ?? "");
    return (
      match !== null &&
      Number(match[1]) === target.season &&
      Number(match[2]) === target.episode &&
      extra.every((tag) => metadata.test(tag))
    );
  });
}
