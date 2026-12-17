import { expect, it } from "vitest";
import { cinemaSelected } from "../../tests/cinema-fixture";
import { matchesEpisode } from "../../domain/playback/identity";

const series = { names: ["Sky Courier", "空便"], year: "2024" };

it.each([
  "Sky.Courier.2024.S01E02.mp4",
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
  "Sky.Courier.2024.S01E02.mkv",
  "Sky.Courier.2024.S01E02\u202e.mp4",
  "Sky.Courier.2024.S01E02.mp4\n",
  "../Sky.Courier.2024.S01E02.mp4",
  "Sky/Courier.2024.S01E02.mp4",
  "Sky..Courier.2024.S01E02.mp4",
  "Sky.Courier.2024.S01E02.<script>.mp4",
])("rejects ambiguous or unsafe filename %s", (name) => {
  expect(matchesEpisode(name, series, cinemaSelected)).toBe(false);
});
