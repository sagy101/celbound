import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { matchRating, ratingFor } from "./client";

const request = vi.fn<typeof fetch>();
const release = {
  id: 50,
  title: "Rainfall Part 2",
  originalTitle: "Ame Part 2",
  date: "2026-10-02",
  mediaType: "tv",
} as const;
const record = {
  id: 50,
  title: "Ame Part 2",
  start_date: "2026-10-02",
  media_type: release.mediaType,
  mean: 8.03,
  num_scoring_users: 1,
  num_list_users: 94000,
  synopsis: "Should stay private",
};
beforeEach(() => {
  request.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubEnv("MAL_CLIENT_ID", "fixture-only");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ["Season 2", "S1", "S2", " [12 episodes]"],
  ["Season 2", "S1", "S2", " 【１２話】"],
  ["Part 2", "Pt. I", "Pt. II", " [12 episodes]"],
  ["Part 2", "Pt. I", "Pt. II", " 【１２話】"],
  ["Season 2", "S1", "S2", "〔 Ep. 12 〕"],
  ["Season 2", "S1", "S2", " (Part 2)"],
  ["Season 2", "S1", "S2", " (Part: 2)"],
  ["Season 2", "S1", "S2", " / Part–2"],
  ["Part 2", "Pt. I", "Pt. II", " [Cour: 2]"],
  ["Season 2", "S1", "S2", " (Cour II)"],
  ["Season 2", "S1", "S2", ", Part 1"],
  ["Season 2", "S1", "S2", " / Part 1"],
  ["Season 2", "S1", "S2", " • Part 1"],
  ["Season 2", "S1", "S2", "・Part 2"],
  ["Part 2", "Pt. I", "Pt. II", " ･ Cour 1"],
  ["Season 2", "S1", "S2", " [Part 1]"],
  ["Part 2", "Pt. I", "Pt. II", " (Cour 2)"],
  ["Part 2", "Pt. I", "Pt. II", ", Cour 1"],
  ["Part 2", "Pt. I", "Pt. II", " / Cour 1"],
  ["Part 2", "Pt. I", "Pt. II", " • Cour 1"],
  ["Part 2", "Pt. I", "Pt. II", " [Cour 1]"],
])("checks %s against %s and %s even before %s", async (edition, wrong, right, suffix) => {
  const rating = (label: string) => {
    const title = "Ame " + label + suffix;
    request.mockResolvedValueOnce(
      Response.json({ ...record, title, alternative_titles: { en: "Rainfall" } }),
    );
    return ratingFor({ ...release, title: "Rainfall", originalTitle: "Ame " + edition });
  };
  expect(await rating(wrong)).toBeNull();
  expect(await rating(right)).toMatchObject({ id: release.id });
});

it.each(["・", "･", "·", "•", "/", ",", "、"])(
  "checks both sides of a shared alias with tight %s part labels",
  (separator) => {
    function match(originalTitle: string, title: string) {
      return matchRating(
        { ...release, title: "Rainfall", originalTitle },
        { ...record, title, alternative_titles: { en: "Rainfall" } },
      );
    }
    const edition = "Cloud Season 2 Part 2";
    for (const [full, short] of [
      [edition, `Cloud S1${separator}Pt. I`],
      [edition, `Cloud S1${separator}Pt. II`],
      [edition, `Cloud S2${separator}Pt. 1`],
      [edition, `Cloud Season 2${separator}Pt I`],
      [edition + " (1996)", `Cloud S2${separator}Pt. II (2026)`],
    ] as const) {
      expect(match(full, short)).toBe("mismatch");
      expect(match(short, full)).toBe("mismatch");
    }
    const same = `Cloud S2${separator}Pt. II`;
    expect(match(edition, same)).toMatchObject({ id: release.id });
    expect(match(same, edition)).toMatchObject({ id: release.id });
  },
);

it("makes no call without an approved client", async () => {
  vi.stubEnv("MAL_CLIENT_ID", " ");
  expect(await ratingFor(release)).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("requests only one public release and uses actual votes even with low support", async () => {
  request.mockResolvedValueOnce(Response.json(record));
  expect(await ratingFor(release)).toEqual({ id: 50, mean: 8.03, votes: 1 });
  const call = request.mock.calls[0];
  if (!call) throw Error("No request");
  const req = new Request(...call);
  expect(req.url).toBe(
    "https://api.myanimelist.net/v2/anime/50?fields=id,title,alternative_titles,media_type,start_date,mean,num_scoring_users",
  );
  expect(req.method).toBe("GET");
  expect(req.headers.get("X-MAL-CLIENT-ID")).toBe("fixture-only");
  expect(req.headers.has("authorization")).toBe(false);
  expect(req.redirect).toBe("error");
  expect(req.cache).toBe("no-store");
  expect(req.body).toBeNull();
});
it.each([
  { id: 52 },
  { title: "Rainfall Part 1" },
  { media_type: "special" },
  { start_date: "2026-10-03" },
  { start_date: "1996-10-02" },
  { start_date: "2026" },
  { mean: null },
  { mean: undefined },
  { mean: 0 },
  { mean: 10.1 },
  { num_scoring_users: 0 },
  { num_scoring_users: -1 },
  { num_scoring_users: undefined },
])("withholds uncertain editions and unsupported ratings %#", async (fields) => {
  request.mockResolvedValueOnce(Response.json({ ...record, ...fields }));
  expect(await ratingFor(release)).toBeNull();
});
it("accepts an exact primary English alias, not a loose synonym", async () => {
  request
    .mockResolvedValueOnce(
      Response.json({ ...record, title: "Different", alternative_titles: { en: release.title } }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ...record,
        title: "Different",
        alternative_titles: { synonyms: [release.title] },
      }),
    );
  expect(await ratingFor(release)).toMatchObject({ mean: 8.03 });
  expect(await ratingFor(release)).toBeNull();
});
it("coalesces one ID, verifies each caller and bounds other in-flight requests", async () => {
  let resolve!: (response: Response) => void;
  const reply = new Promise<Response>((done) => {
    resolve = done;
  });
  request.mockReturnValueOnce(reply).mockResolvedValueOnce(Response.json({ ...record, id: 51 }));
  const one = ratingFor(release),
    two = ratingFor({ ...release, date: "2026-10-03" }),
    other = ratingFor({ ...release, id: 51 });
  expect(await ratingFor({ ...release, id: 52 })).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  resolve(Response.json(record));
  expect(await one).toMatchObject({ id: 50 });
  expect(await two).toBeNull();
  expect(await other).toMatchObject({ id: 51 });
  request.mockResolvedValueOnce(Response.json({ ...record, mean: 7.99 }));
  expect(await ratingFor(release)).toMatchObject({ mean: 7.99 });
  expect(request).toHaveBeenCalledTimes(3);
});
it.each([
  ["Ame Part 1", "Rainfall Part 2", release],
  ["Ame Part 2", "Rainfall Part 1", release],
  ["Ame Cour 2", "Rainfall Cour 1", { ...release, title: "Rainfall Cour 1" }],
  ["Ame 3rd Season", "Rainfall Season 2", { ...release, title: "Rainfall Season 2" }],
])(
  "rejects contradictory numbered editions despite one matching alias (%s, %s)",
  async (primary, english, expected) => {
    request.mockResolvedValueOnce(
      Response.json({ ...record, title: primary, alternative_titles: { en: english } }),
    );
    expect(await ratingFor(expected)).toBeNull();
  },
);

it.each([
  ["Ame Season 1", "雨第2期", ""],
  ["Ame Season 1", "Ame Season-2", ""],
  ["Ame Season 1", "Ame Season: 2", ""],
  ["Ame Season 1", "Ame Season 1.5", ""],
  ["Ame Season 1", "雨 第2シーズン", ""],
  ["Ame Season 1", "雨 第2シーズン 3話", ""],
  ["Ame Season 1", "雨 第2シーズン 2026年", ""],
  ["Ame Cour 2", "雨 第1.5クール", ""],
  ["Ame Part 2", "Ame Part–1", ""],
  ["Ame Cour 1", "雨 第２ｸｰﾙ", ""],
  ["Ame Season 1 Cour 1", "雨第2期第1クール", ""],
  ["Ame Part 1", "雨（第２部）", ""],
  ["雨第1期", "Ame 2nd Season", ""],
  ["雨第1期第2クール", "雨第１期第１クール", ""],
  ["Ame Season 1", "Ame", "雨第2期"],
  ["Ame Season 1", "Ame", "雨第２期～海の章～"],
  ["Ame Part 1", "Ame", "雨第２部★海の章"],
  ["Ame Cour 1", "Ame", "雨第２クール～海の章～"],
  ["Ame Season 1", "Ame", "雨第二期"],
  ["Ame Season 1", "Ame", "雨 シーズン２"],
  ["Ame Part 2", "Ame Part: I", ""],
  ["Ame Part 2", "Ame Part - I", ""],
  ["Ame Season 1", "Ame Season: II", ""],
  ["Ame Season 1 Part 2", "Ame Season1Part1", ""],
  ["Ame Season 1 Part 2 Cour 2", "Ame Season1Part2Cour1", ""],
  ["Ame Season 1", "Ame", "雨第十一期"],
  ["Ame Season 11", "Ame", "雨第二十一期"],
  ["Ame (2026) Season 2 Part 2", "Ame (1996) Season 2 (Part 2)", ""],
  ["Ame (2026) Season 2 Part 2", "Ame (1996) Season 2 [Part 2]", ""],
  ["Ame (2026) Season 2 Part 2", "Ame Season 2 (Part 2) (1996)", ""],
  ["Ame Season 2 (2026) Part 2", "Ame Season 2 (1996) (Part 2)", ""],
  ["Ame (2026) Season 2 Part 2", "Ame (1996) Season 2 [Part II]", ""],
  ["Ame (2026) Season 2 Part 2", "Ame (1996) Season 2 [Part: 2]", ""],
  ["Ame (2026) Season 2 Part 2", "Ame (1996) Season 2〔Pt. II〕", ""],
  ["Ame Season 2 Part 2", "Ame S1 [Pt. 2]", ""],
  ["Ame Season 2 Part 2", "Ame S2 [Pt. 1]", ""],
  ["Ame Season 2 Part 2", "Ame [S1] Part 2", ""],
  ["Ame Season 2 Part 1", "Ame [S1 Part 1]", ""],
  ["Ame Season 2 Part 2", "Ame [S2 Pt. I]E12", ""],
  ["Ame Season 2 Part 1", "Ame [S1/Pt. I]", ""],
  ["Ame Season 2 Part 1", "Ame [S1: Part 1]", ""],
  ["Ame (S1 Part 1)", "Ame Season 2 Part 1", ""],
  ["Ame Season 2 Part 1 Cour 1", "Ame Season 2 【Pt. II Cour 1】", ""],
  ["Ame (2026) Season 2 Part 1", "Ame (1996) 〔Season 2 Part 1〕", ""],
  ["Ame (2026) Season 2 Part 1 Cour 2", "Ame (1996) [S2 Pt. I Cour 2]", ""],
  ["Ame Season 12", "Ame [Season 1]2 episodes", ""],
  ["Ame Season 12", "Ame Second Season 12 episodes", ""],
  ["Ame First Part １２話", "Ame Part 2", ""],
  ["Ame Cour 2", "Ame Cour I Episode 12", ""],
  ["Ame Season 2", "Ame S1 (12 episodes)", ""],
  ["Ame Part 2", "Ame Pt. I 12 eps.", ""],
  ["Ame Season 2", "Ame Season One Ep. 12", ""],
  ["Ame Season 2", "Ame [Season 1]E12", ""],
  ["Ame Season 2", "Ame [S1] (12 episodes)", ""],
  ["Ame Cour 2", "Ame【Cour 1】Episode 12", ""],
  ["Ame Part 2", "Ame [Pt. I]12話", ""],
  ["Ame Season 2 Part 2", "Ame[S2][Part 1]2話", ""],
  ["Ame Season 2 Part 2", "Ame", "雨第２期（パート１）"],
  ["Ame Season 2 Part 2", "Ame", "雨 第２期 【パート１】"],
  ["Ame Season 2 Part 2", "Ame 【S1】 Part 2", ""],
  ["Ame Season 2 Part 2", "Ame 2nd Season Part II", "雨 第２期 パート１"],
  ["Ame Season 2 Part 2", "Ame", "雨第２期パート１"],
  ["Ame (2026) Part 1", "Ame (1996) Part: 1", ""],
  ["Ame (2026) Part 1", "Ame (1996) Part 1", ""],
  ["Ame (2026): Part 2", "Ame (1996): Part 2", ""],
  ["Ame (2026) - Season 2", "Ame (1996) Season 2", ""],
  ["Ame (2026) – Cour II", "Ame (1996) – Cour II", ""],
  ["Ame (2026): Season 2 – Part 1", "Ame (1996) Season 2 Part 1", ""],
  ["Ame Season 2", "Ame 1st-Season", ""],
  ["Ame 2nd Season Part 2", "Ame 2nd Season 1st‐Part", ""],
  ["Ame Cour 2", "Ame Cour (1)", ""],
  ["Ame Cour 2", "Ame Cour (I)", ""],
  ["Mori Season 1", "Mori S2/Pt. I/Cour (I)", ""],
  ["Mori S2/Pt. I/Cour (I)", "Mori Season 1", ""],
  ["Mori Season 1", "Mori S2/Pt. I/Cour (I) (2026)", ""],
  ["Mori (1996)", "Mori S2/Pt. I/Cour (I) (2026)", ""],
  ["Ame Season 1 Cour 2", "Ame Season 1 Cour #1", ""],
  ["Ame Cour 2", "Ame Cour ＃ １", ""],
  ["Ame Cour 2", "Ame Cour No. 1", ""],
  ["Ame Cour 2", "Ame", "雨 第1クール目"],
  ["Ame Cour 2", "Ame", "雨 １クール目"],
  ["Ame Cour 2", "Ame", "雨 一クール目"],
  ["Ame Cour 2", "Ame", "雨 第一クール目"],
  ["Ame Cour 5", "Ame", "雨 第1.5クール目"],
  ["Ame Season 2", "Ame Season #1", ""],
  ["Ame Part 2", "Ame Part (I)", ""],
  ["Ame Part 2", "Ame Part No. 1", ""],
  ["Ame Season 1", "Ame Second Season #1", ""],
  ["Ame Part 2", "Ame First Part (II)", ""],
  ["Ame Cour 2", "Ame First Cour No. 2", ""],
  ["Ame Cour 2", "Ame First Cour (2)", ""],
  ["Ame Part 2", "Ame Part（１）", ""],
  ["Ame Season 2", "Ame", "雨 第1期後半"],
  ["Ame Part 2", "Ame", "雨 第一部前半"],
  ["Ame Cour 1", "Ame", "雨 第２クール放送版"],
  ["Ame Season 2", "Ame", "雨 シーズン1後半"],
  ["Ame Season 2 Part 2", "Ame S2 Pt. I", ""],
  ["Ame Season 2 Part 2", "Ame S1 Pt. II", ""],
  ["Ame Season 2 Part 2", "Ame First Season Second Part", ""],
  ["Ame Season 2 Part 2", "Ame Season I Second Part", ""],
  ["Ame Season 2 Part 2 Cour 1", "Ame S1 Second Part First Cour", ""],
  ["Ame S2", "Ame S1", ""],
  ["Ame Season 2 Part 1", "Ame S1: Pt. 1", ""],
  ["Ame Season 2", "Ame S01 – Return", ""],
  ["Ame Season 2", "Ame S1 (2026)", ""],
  ["Ame Season 2", "Ame (S1)", ""],
  ["Ame Season 2", "Ame (S1): Return", ""],
  ["Ame Season 2 Part 1", "Ame S1-Part 1", ""],
  ["Ame Part 2", "Ame Pt. I (2026)", ""],
  ["Ame (2026) Part 2", "Ame Pt. 2 (1996)", ""],
  ["Ame Part 2", "Ame Pt. I: Return", ""],
  ["Ame Season 2", "Ame", "雨 第一期前編"],
  ["Ame Season 2", "Ame", "雨 シーズン１総集編"],
  ["Ame Cour 2", "Ame", "雨 １クール目後編"],
  ["Ame Part 2", "Ame", "雨 第一部完結編"],
  ["Ame (1996) Season 2", "Ame Season 2 (2026)", ""],
  ["Ame Season 2 (1996) Part 1", "Ame (2026) Season 2 Part 1", ""],
  ["Ame 2nd Season", "Ame S01", ""],
  ["Ame Season 2 Pt. 2", "Ame Season 2 Pt. 1", ""],
  ["Ame 2nd Season Part 2", "Ame 2nd Season Pt. 1", ""],
  ["Ame S02 Pt. 2", "Ame S01 Pt. 2", ""],
  ["Ame Season 2 Part 2", "Ame S2 Pt 1", ""],
  ["Ame 2nd Season", "Ame First Season", ""],
  ["Ame Part 3", "Ame Second Part", ""],
  ["Ame Season Two", "Ame Season One", ""],
  ["Ame Season 2 Part 1", "Ame Season 2 Part Two", ""],
  ["Ame Season 2 Part 1", "Ame Season One Part One", ""],
  ["Ame Season 2 Cour 2", "Ame Season Two Cour One", ""],
  ["Ame Season 2", "Ame Season One Part Two Cour Three", ""],
  ["Ame Season 2", "Ame S1 Part Two", ""],
  ["Ame Season Nineteen", "Ame Season XX", ""],
  ["Ame Part 2", "Ame Part: One", ""],
  ["Ame Final Season Part 2", "Ame Final Season Part: I", ""],
  ["Ame Final Season Part 2", "Ame Final Season Part – I", ""],
  ["Ame Final Season Part 2", "Ame Final Season Part: One", ""],
  ["Ame Cour 4", "Ame Third Cour", ""],
  ["Ame Season 2 Part 1", "Ame First Season Part I", ""],
  ["Ame Season 2", "Ame SeasonⅠ", ""],
  ["Ame Season 12", "Ame Season XI", ""],
  ["Ame Part 11", "Ame PartⅫ", ""],
  ["Ame Season 12", "Ame Eleventh Season", ""],
  ["Ame Part 2", "The Part I: A Memoir", ""],
  ["Ame Part 1", "Ame Part II", ""],
  ["Ame Part 2", "Ame Part I: Dawn", ""],
  ["Ame Season 1", "Ame Season Ⅱ", ""],
  ["Ame Season 2", "Ame Season I Part 2", ""],
  ["Ame Season 2", "Ame Season I Cour II", ""],
  ["Ame Cour 1", "Ame Cour2", ""],
  ["Ame (2026)", "Ame (1996)", ""],
  ["Ame (2026)", "Ame ( 1996 )", ""],
  ["Ame (2026)", "Ame（　１９９６　）", ""],
  ["Ame Season 1", "Ame 2ndSeason", ""],
])(
  "withholds the score when a shared alias masks an explicit conflict (%s, %s, %s)",
  async (originalTitle, primary, ja) => {
    request.mockResolvedValueOnce(
      Response.json({ ...record, title: primary, alternative_titles: { en: "Rainfall", ja } }),
    );
    expect(await ratingFor({ ...release, title: "Rainfall", originalTitle })).toBeNull();
  },
);

it.each(["雨 第０３期第１クール 第２部", "雨 第2話 第2巻 第2期生 第1部隊", "雨 2 期 3 クール"])(
  "preserves independent edition numbers and ignores unrelated numbering (%s)",
  async (ja) => {
    const originalTitle = "Ame 3rd Season Part 2 Cour 1";
    request.mockResolvedValueOnce(
      Response.json({ ...record, title: originalTitle, alternative_titles: { ja } }),
    );
    expect(await ratingFor({ ...release, originalTitle })).toMatchObject({ id: 50 });
  },
);

it.each([
  ["Ame Season 2 Part 1", "Ame 2ndSeason Part I", "雨第二期～第一部★海の章"],
  ["Ame Season 2 Cour 1", "Ame Season Ⅱ", "雨 シーズン２ 第１クール"],
  ["Ame Season 2", "雨 第2シーズン 2026", ""],
  ["Ame Part 2", "Ame Part: Ⅱ", ""],
  ["Ame Part 2", "The Part: I Remember", ""],
  ["Ame (2026) Season 2 Part 2", "Ame (2026) Season 2 [Part 2]", ""],
  ["Ame Season 2 Part 2", "Ame [S2] Part 2", "雨 第２期 パート２"],
  ["Ame Season 2 Part 1", "Ame [S2 Part 1]", ""],
  ["Ame Season 2 Part 1 Cour 2", "Ame 【S2 Pt. I Cour 2】", ""],
  ["Ame (2026) Season 2 Part 1", "Ame (2026) 〔Season 2 Part 1〕", ""],
  ["Ame Season 2 Part 1", "Train [S1-E2 Part 1]", ""],
  ["Ame Season 2", "Model [S1.2026]", ""],
  ["Ame Part 2", "Agent [Pt. 1.101]", ""],
  ["Ame Season 2", "Train [S1/]", ""],
  ["Ame Season 2 Part 1", "Model [S1 PTX]", ""],
  ["Ame Season 2 Part 1", "Model [S1 S2]", ""],
  ["Ame Season 2 Part 1", "Model [Pt. II S1]", ""],
  ["Ame Season 2 Part 1", "Model [S1 Pt. IIX]", ""],
  ["Ame Season 2 Part 2", "Agent [S1 Part I Remember]", ""],
  ["Ame Season 2 Part 1", "Train [S1 Part 1)", ""],
  ["Ame Season 2", "Ame [Season 2]12 episodes", ""],
  ["Ame Season 2", "Ame Second Season 12 episodes", ""],
  ["Ame First Part １２話", "Ame Part 1", ""],
  ["Ame Season 2", "Ame Second Season 12 Eps.", ""],
  ["Ame Season 2", "Ame Season 2 Episode 12", ""],
  ["Ame Season 2", "Ame 【Season 2】12話", ""],
  ["Ame Season 2", "Ame [Season 2] 12話", ""],
  ["Ame Season 2", "Ame [S2]12 episodes", ""],
  ["Ame Part 2", "Ame [Pt. II]E12", "雨 第２期（パート２）"],
  ["Ame Season 2 Part 2", "Ame[S2][Part 2]12話", "雨 第２期 【パート２】"],
  ["Ame Season 2 Part 2", "Ame S2 [Pt. 2]", "雨第２期パート２"],
  ["Ame Season 2 Part 2", "Ame 【S2】 [Pt. II]", "雨 第２期 アパート１"],
  ["Ame Season 2 Part 2", "Train [S1 Express] Part 2", "雨 第２期 デパート１"],
  ["Ame Season 2 Part 2", "Train 86[S1-E2] Part 2", "雨 第２期 パート１名"],
  ["Ame Season 2 Part 2", "Ame [S1-E2] Part 2", "雨 第２期 パート１人"],
  ["Ame Season 2 Part 2", "Agent [Pt. 1-101]", "雨 第２期 パート２０２６"],
  ["Ame Season 2 Part 2", "Agent [S1) Part 2", "雨 第２期 パートナー１"],
  ["Route 86 (2026) Part 2", "Route 87 (1996) [Part 2]", ""],
  ["Ame (2026) Part 1", "Ame (2026) Part 1", ""],
  ["Ame (2026): Part 2", "Ame (2026) – Part II", ""],
  ["Ame (2026) - Season 2", "Ame (2026): 2nd-Season", "雨 第２期後半"],
  ["Ame Season 2 Part 1", "Ame 2nd-Season 1st‐Part", "雨 シーズン２前半"],
  ["Ame Cour 2", "Ame Cour (2)", "雨 第２クール放送版"],
  ["Ame Cour 2", "Ame Cour (II)", "雨 第二クール目"],
  ["Mori Season 2 Part 1 Cour 1", "Mori S2/Pt. I/Cour (I)", ""],
  ["Mori (2026) Season 2 Part 1 Cour 1", "Mori S2/Pt. I/Cour (I) (2026)", ""],
  ["Mori Season 1 Part 2 Cour 2", "Mori S2/Pt. I/Cour (I) Remember", ""],
  ["Mori Season 1 Part 2 Cour 2", "Mori S2/Pt. I/Cour (IIX)", ""],
  ["Ame Season 1 Cour 2", "Ame Season 1 Cour #2", "雨 ２クール目"],
  ["Ame Cour 2", "Ame Cour ＃ ２", "雨 二クール目"],
  ["Ame Cour 2", "Ame Cour No. 2", "雨 第２クール目"],
  ["Ame Cour 2", "Ame #1", "雨 全１クール"],
  ["Ame Cour 2", "Ame No. 1", "雨 1クール目標"],
  ["Ame Cour 2", "Ame Cour #2026", "雨 １クール作品"],
  ["Ame Cour 1.5", "Ame", "雨 第1.5クール目"],
  ["Ame Season 2", "Ame Season #2", ""],
  ["Ame Part 2", "Ame Part (II)", ""],
  ["Ame Part 2", "Ame Part No. 2", ""],
  ["Ame Season 2", "Ame Second Season #1", ""],
  ["Ame Part 1", "Ame First Part (II)", ""],
  ["Ame Cour 1", "Ame First Cour No. 2", ""],
  ["Ame Cour 1", "Ame First Cour (2)", ""],
  ["Mori Cour 2", "Mori First Cour: II", ""],
  ["Ame Part 2", "Ame Part（２）", "雨 第二部後半"],
  ["Ame Part 2", "The Last Part (2026)", "雨 第一部隊"],
  ["Ame (2026): 7 Days", "Ame (1996): 7 Nights", ""],
  ["Route 86 (2026): Part 2", "Route 87 (1996): Part 2", ""],
  ["Ame Season 2 Part 1", "Ame S2 Pt. I", ""],
  ["Ame Season 2 Part 1", "Ame Second Season First Part", ""],
  ["Ame Season 2 Part 2 Cour 1", "Ame S2 Second Part First Cour", ""],
  ["Ame Season 2 Part 1", "Ame S02 Pt. 1", ""],
  ["Ame 2nd Season", "Ame Second Season", ""],
  ["Ame Part 2 Cour 1", "Ame Second Part Cour I", ""],
  ["Ame Season 12", "Ame Twelfth Season", ""],
  ["Ame Season 11", "Ame Season XI", ""],
  ["Ame Season 12", "Ame SeasonⅫ", ""],
  ["Ame Season 2", "The First Season of Snow", ""],
  ["Ame Part 2", "The First Part of My Story", ""],
  ["Ame Season 2 Part 1 Cour 3", "Ame Season Two Part One Cour Three", ""],
  ["Ame Season 20 Part 2", "Ame Season Twenty Part Two", ""],
  ["Ame Final Season Part 2", "Ame Final Season Part: Two", ""],
  ["Ame Part 2", "The Part One Remembers", ""],
  ["Ame Season 2", "A Season One Day", ""],
  ["Ame Part 2", "The Part One’s Given", ""],
  ["Ame Part 2", "A Part One-Man Show", ""],
  ["Ame Season 21", "Ame Season Twenty-One", ""],
  ["Ame Part 2", "Ame Parti", ""],
  ["Ame Part 2", "Ame Part IIII", ""],
  ["Ame Season 2", "Route S1 Express", ""],
  ["Ame Season 2", "Route S1-Express", ""],
  ["Ame Season 2", "Model S1-2026", ""],
  ["Ame Season 2", "Ame S1-E2", ""],
  ["Ame Part 2", "Agent Pt. 1-101", ""],
  ["Ame Season 2", "S1: Part 1", ""],
  ["Ame Season 2", "Ame S2: Return", "雨 第二期前編"],
  ["Ame (1996) Season 2", "Ame Season 2 (1996)", ""],
  ["Ame (1996) Season 2", "Michi Season 2 (2026)", ""],
  ["Ame Season 2", "Ame S1 [12]", ""],
  ["Ame Season 2", "Ame S1 [12 episodes)", ""],
  ["Ame Season 2", "Ame S1 [12 episodes later]", ""],
  ["Ame Season 2", "Model S2026", ""],
  ["Ame Season 2", "Agent S1 [Part I Remember]", ""],
  ["Ame Season 2 Part 2", "Agent S1・Pt. I Remember", ""],
  ["Ame Season 2 Part 2", "Model S1･Pt. 1-101", ""],
  ["Ame Part 2", "Model/PTX", ""],
  ["Ame Part 2", "Model・PTI", ""],
  ["Ame Part 2", "Model/PT1", ""],
  ["Ame Season 2 Part 2", "Model S1/PTX", ""],
  ["Ame Season 2", "Model S1 / Parts 101", ""],
  ["Ame Season 2", "Train S1 (Departure)", ""],
  ["Ame Season 2", "S1", ""],
  ["Ame Season 2", "ClassS1", ""],
  ["Ame Season 2", "Ame S1E2", ""],
  ["Ame Season 2", "86 Days 1996", ""],
  ["Ame Part 2", "Agent Pt. 101", ""],
  ["Ame (2026) Days", "Ame (1996) Nights", ""],
  ["Ame Season 1 Part 2", "Ame Season1Part2", ""],
  ["Ame Season 1 Part 2 Cour 2", "Ame Season1Part2Cour2", ""],
  ["Ame Season 11", "Ame", "雨第十一期"],
  ["Ame Season 21", "Ame", "雨第二十一期"],
  ["Ame Season 1", "Ame", "雨第十一期生"],
  ["Ame Part 2", "The Part I Remember", "雨 第一部隊"],
  ["Ame Part 2", "The Part I Season With Salt", ""],
  ["Ame Season 1 Part 2", "Ame Season I Part II", ""],
  ["Ame Part 2", "The Part I'm Missing", ""],
  ["Ame Part 2", "The Part I’ve Lost", ""],
  ["Ame (2026)", "Ame ( 2026 )", ""],
  ["Ame (2026)", "Ame （２０２６）", ""],
  ["Ame 2026", "Ame 1996", ""],
  ["Ame Season 1.5", "Ame 1.5th Season", "雨 第２期生"],
])("keeps a compatible shared alias (%s, %s, %s)", async (originalTitle, primary, ja) => {
  request.mockResolvedValueOnce(
    Response.json({ ...record, title: primary, alternative_titles: { en: "Rainfall", ja } }),
  );
  expect(await ratingFor({ ...release, title: "Rainfall", originalTitle })).toMatchObject({
    id: 50,
  });
});

it.each(["12 episodes", "[12 episodes]", "【１２話】"])(
  "keeps %s in the title when checking for an exact alias",
  async (count) => {
    const title = release.originalTitle + " " + count;
    request.mockResolvedValueOnce(Response.json({ ...record, title }));
    expect(await ratingFor(release)).toBeNull();
    request.mockResolvedValueOnce(Response.json({ ...record, title }));
    expect(await ratingFor({ ...release, originalTitle: title })).toMatchObject({ id: release.id });
  },
);

it("does not use equivalent suffixes alone to establish a title match", async () => {
  request.mockResolvedValueOnce(Response.json({ ...record, title: "Ame Pt. 2" }));
  expect(await ratingFor(release)).toBeNull();
});

it("never uses a Japanese alternate title alone to establish a match", async () => {
  request.mockResolvedValueOnce(
    Response.json({ ...record, title: "Other", alternative_titles: { ja: "雨第2期" } }),
  );
  expect(await ratingFor({ ...release, originalTitle: "雨第2期" })).toBeNull();
});

it("keeps independent season and part numbers and equivalent full-width digits", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      ...record,
      title: "Ame Season 3 Part ０２",
      alternative_titles: { en: release.title },
    }),
  );
  expect(await ratingFor(release)).toMatchObject({ id: 50 });
});

it("recovers after timeout, malformed data and throttling without retrying automatically", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  request
    .mockRejectedValueOnce(new DOMException("late", "TimeoutError"))
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(new Response("broken"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "120" } }))
    .mockResolvedValueOnce(Response.json(record));
  for (let i = 0; i < 5; i++) expect(await ratingFor(release)).toBeNull();
  vi.setSystemTime(Date.now() + 61000);
  expect(await ratingFor(release)).toBeNull();
  expect(request).toHaveBeenCalledTimes(5);
  vi.setSystemTime(Date.now() + 61000);
  expect(await ratingFor(release)).toMatchObject({ mean: 8.03 });
});
