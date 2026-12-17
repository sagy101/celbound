import { expect, it } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { matchesEpisode } from "../../domain/playback/identity";

const series = { names: ["Sky Courier", "空便"], year: "2024" };

it.each([
  "Sky.Courier.2024.S01E02.mp4",
  "Sky.Courier.2024.S01E02.mkv",
  "Sky Courier (2024) - s1e2 [1080p] [H264] [AAC].mp4",
  "空便.2024.S01E02.720p.VP9.webm",
])("identifies the explicit episode rather than the queue gap in %s", (name) => {
  expect(matchesEpisode(name, series, cinemaSelected)).toBe(true);
});

it.each([
  "Other.Show.2024.S01E02.mp4",
  "Sky.Courier.1995.S01E02.mp4",
  "Sky.Courier.S01E02.mp4",
  "Sky.Courier.Part.2.2024.S01E02.mp4",
  "Sky.Courier.2024.S01E02.Cour.2.mp4",
  "Sky.Courier.2024.S02E02.mp4",
  "Sky.Courier.2024.S01E020.mp4",
  "Sky.Courier.2024.S01E01.mp4",
  "Sky.Courier.2024.S00E02.mp4",
  "Sky.Courier.2024.02.mp4",
  "Sky.Courier.2024.1x02.mp4",
  "Sky.Courier.2024.S01E02E03.mp4",
  "Sky.Courier.2024.S01E02-03.mp4",
  "Sky.Courier.2024.S01E02.S01E03.mp4",
  "Sky.Courier.2024.S01E02.sample.mp4",
  "Sky.Courier.2024.S01E02.trailer.mp4",
  "Sky.Courier.2024.S01E02.mp4.exe",
  "Sky.Courier.2024.S01E02.exe.mp4",
  "Sky.Courier.2024.S01E02\u202e.mp4",
  "Sky.Courier.2024.S01E02.mp4\n",
  "../Sky.Courier.2024.S01E02.mp4",
  "Sky/Courier.2024.S01E02.mp4",
  "Sky..Courier.2024.S01E02.mp4",
  "Sky.Courier.2024.S01E02.<script>.mp4",
])("rejects ambiguous or unsafe filename %s", (name) => {
  expect(matchesEpisode(name, series, cinemaSelected)).toBe(false);
});

const titled = { ...series, episodeTitle: "The Old Hangar" };

it.each([
  "Sky.Courier.S01E02.The.Old.Hangar.720p.WEB-DL.x264-IA.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.mkv",
  "Sky.Courier.S01E02.The.Old.Hangar.x264-IA.mkv",
  "Sky Courier (2024) S01E02 THE OLD HANGAR [1080p] [AAC].mp4",
  "空便_S01E02_The_Old_Hangar.webm",
  "Sky.Courier.2024.S01E02.720p.webm",
])("accepts the exact verified title or the original year-based match in %s", (name) => {
  expect(matchesEpisode(name, titled, cinemaSelected)).toBe(true);
});

it.each([
  "Sky.Courier.S01E02.mp4",
  "Sky.Courier.S01E02.1080p.webm",
  "Other.Show.S01E02.The.Old.Hangar.mp4",
  "Sky.Courier.1995.S01E02.The.Old.Hangar.mp4",
  "Sky.Courier.S02E02.The.Old.Hangar.mp4",
  "Sky.Courier.S01E03.The.Old.Hangar.mp4",
  "Sky.Courier.S01E02E03.The.Old.Hangar.mp4",
  "Sky.Courier.S01E02-03.The.Old.Hangar.mp4",
  "Sky.Courier.S01E02.The.New.Hangar.mp4",
  "Sky.Courier.S01E02.The.Old.mp4",
  "Sky.Courier.S01E02.The.Old.Hangars.mp4",
  "Sky.Courier.2024.S01E02.The.Old.Hangar.Extra.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.S01E03.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.sample.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.IA.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.x264.IA.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.x264-Other.mp4",
  "Sky.Courier.S01E02.The.Old.Hangar.x264-IA.trailer.mp4",
  "../Sky.Courier.S01E02.The.Old.Hangar.mp4",
])("rejects conflicting or incomplete title evidence in %s", (name) => {
  expect(matchesEpisode(name, titled, cinemaSelected)).toBe(false);
});

it.each([
  "Episode 2",
  "Episode02",
  "Pilot",
  "02",
  "2024",
  "Go",
  "Untitled",
  "The Old Hangar S02E03",
  "The Old Hangar Sample",
  "The Old Hangar Extras",
  "The Old Hangar Trailer",
  "1080p WEB-DL",
  "720p WEB-DL x264-IA",
  "The Old Hangar x264-IA",
])(
  "does not let an uninformative or ambiguous catalog title qualify a file: %s",
  (episodeTitle) => {
    const file = "Sky.Courier.S01E02." + episodeTitle + ".mp4";
    expect(matchesEpisode(file, { ...series, episodeTitle }, cinemaSelected)).toBe(false);
  },
);

it("requires a verified episode title to use a filename without a year", () => {
  expect(matchesEpisode("Sky.Courier.S01E02.The.Old.Hangar.mp4", series, cinemaSelected)).toBe(
    false,
  );
});

it("rejects a range even if its last number also starts the episode title", () => {
  expect(
    matchesEpisode(
      "Sky.Courier.S01E02-03.Nights.720p.mp4",
      { ...series, episodeTitle: "03 Nights" },
      cinemaSelected,
    ),
  ).toBe(false);
});

const releaseTails = [
  ".1080p.CR.WEB-DL.DUAL.AAC2.0.H.264.MSubs-ToonsHub.mkv",
  ".1080p.CR.WEB-DL.DUAL.AAC2.0.H.264-VARYG.mkv",
  ".1080p.CR.WEB-DL.JPN.AAC2.0.H.264.MSubs-ToonsHub.mkv",
  ".1080p.CR.WEB-DL.AAC2.0.H.264-VARYG.mkv",
  ".1080p.CR.WEB-DL.DDP2.0.H.264-TRB.mkv",
] as const;

it.each(releaseTails)("accepts %s only after the verified episode title", (tail) => {
  const file = "Sky.Courier.S01E02.The.Old.Hangar" + tail;
  expect(matchesEpisode(file, titled, cinemaSelected)).toBe(true);
  expect(matchesEpisode(file, series, cinemaSelected)).toBe(false);
  expect(matchesEpisode("Sky.Courier.2024.S01E02" + tail, titled, cinemaSelected)).toBe(false);
  expect(matchesEpisode("Sky.Courier.S01E02" + tail, titled, cinemaSelected)).toBe(false);
});

const verified = "Sky.Courier.S01E02.The.Old.Hangar";
const releaseTail = releaseTails[0];

it.each([
  "Sky.Courier.S01E02-03.The.Old.Hangar" + releaseTail,
  "Sky.Courier.S01E02E03.The.Old.Hangar" + releaseTail,
  "Sky.Courier.S01E01.The.Old.Hangar" + releaseTail,
  "Sky.Courier.S01E02.The.New.Hangar" + releaseTail,
  verified + ".sample" + releaseTail,
  verified + ".1080p.CR.WEB-DL.DUAL.AAC2.0.H.264.MSubs-Other.mkv",
  verified + ".1080p.CR.WEB-DL.DUAL.AAC2.0.H.264.MSubs-VARYG.mkv",
  verified + ".1080p.CR.WEB-DL.UNKNOWN.AAC2.0.H.264-VARYG.mkv",
  verified + ".1080p.CR.WEB-DL.AAC2.0.H.264-TRB.mkv",
  verified + ".1080p.CR.WEB-DL.DDP2.0.H.264-TRB.trailer.mkv",
  verified + ".x264.IA.mkv",
  verified + ".x264-Other.mkv",
  verified + releaseTail + ".exe",
])("rejects contradictory MKV evidence or unverified release tags in %s", (file) => {
  expect(matchesEpisode(file, titled, cinemaSelected)).toBe(false);
});

it.each(["Episode 2", "Pilot", "Unknown", "1080p WEB-DL"])(
  "rejects an ambiguous catalog title before an otherwise valid MKV suffix: %s",
  (episodeTitle) => {
    const file = "Sky.Courier.S01E02." + episodeTitle + releaseTail;
    expect(matchesEpisode(file, { ...series, episodeTitle }, cinemaSelected)).toBe(false);
  },
);
