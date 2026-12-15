import { freeze, windowMs, type Snapshot } from "./snapshot";
import { sampleOutcomes } from "./synthetic";

interface Story {
  group: "conflict" | "popularity" | "distractors" | "unusual";
  size: number;
  fans: number;
  // Catalog positions, fixed before local ranking. Two positions give opposing profiles.
  targets: [number] | [number, number];
  themes: [string, string];
  alternatives: [string, string];
}

const stories: Story[] = [
  {
    group: "conflict",
    size: 24,
    fans: 7,
    targets: [4, 19],
    themes: ["Mountain Rescue", "Survival"],
    alternatives: ["Teamwork", "Betrayal"],
  },
  {
    group: "conflict",
    size: 30,
    fans: 15,
    targets: [26],
    themes: ["Ghosts", "Folklore"],
    alternatives: ["Healing", "Possession"],
  },
  {
    group: "popularity",
    size: 30,
    fans: 18,
    targets: [25, 6],
    themes: ["Street Racing", "Mechanics"],
    alternatives: ["Mentorship", "Gambling"],
  },
  {
    group: "popularity",
    size: 20,
    fans: 5,
    targets: [12],
    themes: ["Ballet", "Stage Fright"],
    alternatives: ["Friendship", "Love Triangle"],
  },
  {
    group: "distractors",
    size: 26,
    fans: 9,
    targets: [17, 3],
    themes: ["Archaeology", "Lost Civilization"],
    alternatives: ["Linguistics", "Treasure Hunting"],
  },
  {
    group: "distractors",
    size: 30,
    fans: 21,
    targets: [22],
    themes: ["Courtroom", "Witnesses"],
    alternatives: ["Cross Examination", "Mind Reading"],
  },
  {
    group: "unusual",
    size: 28,
    fans: 13,
    targets: [8, 24],
    themes: ["Deep Sea", "Cooking"],
    alternatives: ["Marine Biology", "Alchemy"],
  },
  {
    group: "unusual",
    size: 22,
    fans: 2,
    targets: [10],
    themes: ["Clockmaking", "Diplomacy"],
    alternatives: ["Espionage", "Assassination"],
  },
];

const genres = [
  "Adventure",
  "Comedy",
  "Drama",
  "Fantasy",
  "Mystery",
  "Sports",
  "Sci-Fi",
  "Action",
  "Music",
  "Romance",
  "Thriller",
  "Supernatural",
  "Slice of Life",
  "Horror",
  "Mecha",
];
const settings = [
  "Workplace",
  "Island",
  "School",
  "Small Town",
  "Capital",
  "Wilderness",
  "Academy",
];
const motifs = [
  "Rivals",
  "Siblings",
  "Growing Up",
  "Reunion",
  "Secrets",
  "Exile",
  "Memory Loss",
  "Travel",
];

// Both polarities appear together on compromised choices. The clean alternatives
// share the two themes, so swapping the last preference changes the best match.
function tags(story: Story, position: number) {
  const [left, right] = story.alternatives;
  const [first, second] = story.themes;
  if (position === story.targets[0]) return [first, second, left];
  if (position === story.targets[1]) return [first, second, right];
  const motif = motifs[position % motifs.length];
  if (!motif) throw Error("Missing fictional motif");
  switch (story.group) {
    case "conflict":
      return position % 2 ? [first, second, left, right] : [first, motif];
    case "popularity":
      return position % 5 ? [position % 2 ? first : second, motif] : [left, right, motif];
    case "distractors":
      return position % 3 ? [first, second, motif] : [second, left, right];
    case "unusual":
      return position % 3 ? [position % 2 ? first : second, motif] : [left, right, motif];
  }
}

function edition(
  story: Story,
  caseId: number,
  cutoff: number,
  liked: string,
  avoided: string,
): Snapshot {
  const [first, second] = story.themes;

  return {
    caseId,
    cutoff,
    library: [],
    dismissed: [],
    sequels: [],
    stale: [],
    events: [],
    context: {
      ["Tag: " + first]: 4,
      ["Tag: " + second]: 4,
      ["Tag: " + liked]: 1,
      ["Tag: " + avoided]: -1,
    },
    candidates: Array.from({ length: story.size }, (_, i) => {
      const position = i + 1;
      const id = caseId * 100 + position;
      const genre = genres[i % genres.length];
      const setting = settings[i % settings.length];
      if (!genre || !setting) throw Error("Missing fictional setting");
      const recommended = position <= story.fans;
      const quality = recommended ? 96 - i : 72 + (i % 12);
      const names = [setting, ...tags(story, position)].map((t) => "Tag: " + t);
      return {
        id,
        tmdbId: 10000 + id,
        genres: [genre],
        quality,
        popularity: quality * quality,
        recommended,
        features: Object.fromEntries(["Genre: " + genre, ...names].map((key) => [key, 1])),
      };
    }),
  };
}

// Entirely authored references. No viewing data, provider responses or personal outcomes.
export function poolScreen() {
  // Overlap the observation windows of opposite views of one story. They
  // contribute two scores but only one group to a paired interval.
  const day = 86400000;
  const cases: Snapshot[] = [];
  const references = stories.flatMap((story, catalog) =>
    story.targets.map((position, i) => {
      const caseId = cases.length + 1;
      const cutoff = Date.UTC(2024, 0, 1) + catalog * (windowMs + 2 * day) + i * day;
      const liked = story.alternatives[i === 0 ? 0 : 1];
      const avoided = story.alternatives[i === 0 ? 1 : 0];
      cases.push(edition(story, caseId, cutoff, liked, avoided));
      return {
        caseId,
        group: story.group,
        target: caseId * 100 + position,
        rationale: story.themes.join(" and ") + " with " + liked + " and without " + avoided + ".",
      };
    }),
  );
  const manifest = freeze(cases);
  const labels = sampleOutcomes(manifest);
  for (const [i, row] of labels.outcomes.entries()) {
    const reference = references[i];
    if (!reference || !row.start) throw Error("Missing fictional reference");
    row.start.id = reference.target;
    row.draws = [];
  }
  return { manifest, labels, references };
}
