import { digest, freeze, windowMs, type Snapshot } from "./snapshot";

interface Theme {
  setting: string;
  interests: [string, string];
  tension: [string, string];
  genres: [string, string];
  details: [string, string];
}

// Each fictional pair shares a setting but offers a different narrative focus.
const themes: Theme[] = [
  {
    setting: "Lunar Colony",
    interests: ["Terraforming", "Orbital Rescue"],
    tension: ["Found Family", "Memory Erasure"],
    genres: ["Sci-Fi", "Adventure"],
    details: ["Hydroponics", "First Contact"],
  },
  {
    setting: "Traveling Theater",
    interests: ["Stagecraft", "Impersonation"],
    tension: ["Secret Identity", "Cruel Humor"],
    genres: ["Drama", "Comedy"],
    details: ["Puppetry", "Apprenticeship"],
  },
  {
    setting: "Shrine Town",
    interests: ["Local Legends", "Yokai"],
    tension: ["Spirit Contracts", "Body Horror"],
    genres: ["Mystery", "Supernatural"],
    details: ["Lantern Festival", "Oral History"],
  },
  {
    setting: "Cycling Club",
    interests: ["Hill Climbing", "Relay Racing"],
    tension: ["Tactical Rivalry", "Bullying"],
    genres: ["Sports", "Drama"],
    details: ["Mountain Roads", "Endurance"],
  },
  {
    setting: "Radio Station",
    interests: ["Sound Design", "Live Broadcasts"],
    tension: ["Anonymous Letters", "Love Triangle"],
    genres: ["Music", "Romance"],
    details: ["Field Recording", "Birdsong"],
  },
  {
    setting: "Floating Islands",
    interests: ["Mapmaking", "Airship Crews"],
    tension: ["Smuggling", "Graphic Violence"],
    genres: ["Fantasy", "Action"],
    details: ["Ruined Cities", "Exploration"],
  },
  {
    setting: "Museum",
    interests: ["Art Restoration", "Stolen Art"],
    tension: ["Undercover Work", "Hostage Situations"],
    genres: ["Slice of Life", "Thriller"],
    details: ["Ink Painting", "Craftsmanship"],
  },
  {
    setting: "Desert Railway",
    interests: ["Locomotives", "Mechanical Pilots"],
    tension: ["Resource Scarcity", "Military Propaganda"],
    genres: ["Adventure", "Mecha"],
    details: ["Steam Power", "Long Journeys"],
  },
];

function catalog(theme: Theme, index: number) {
  const {
    setting,
    interests: [left, right],
    tension: [bonus, avoid],
    genres,
    details,
  } = theme;
  const caseId = 101 + index;
  // Cross two conflict strengths with both directions of fan support and rating advantage.
  const strength = index < 4 ? 1 : 1.5;
  const cleanFans = index % 2 === 0;
  const cleanHigher = index % 4 < 2;
  const candidates: Snapshot["candidates"] = [];
  function add(genre: string, quality: number, recommended: boolean, ...tags: string[]) {
    const id = caseId * 100 + candidates.length + 1;
    const traits = ["Genre: " + genre, ...tags.map((tag) => "Tag: " + tag)];
    candidates.push({
      id,
      tmdbId: 100000 + id,
      genres: [genre],
      features: Object.fromEntries(traits.map((key) => [key, 1])),
      quality,
      popularity: quality ** 2,
      recommended,
    });
    return id;
  }
  // One contender has two matches. The other's extra positive offsets its
  // dislike after preference encoding. Neutral details equalize trait counts.
  const clean = add(genres[0], cleanHigher ? 88 : 79, cleanFans, setting, left, ...details);
  const conflict = add(genres[1], cleanHigher ? 79 : 88, !cleanFans, setting, right, bonus, avoid);
  add("Drama", 83, true, setting, bonus, "Second Chances");
  add("Mystery", 85, false, left, right, "Disappearance");
  add("Comedy", 76, false, setting, left, avoid, "Roommates");
  add("Adventure", 81, true, right, bonus, "Road Trip");
  add("Fantasy", 78, true, setting, "Time Loop");
  add("Romance", 86, false, left, bonus, "Childhood Friends");
  add("Thriller", 90, false, right, avoid, "Conspiracy");
  add("Slice of Life", 92, false, "Bookshop", "Neighborhood Cats");

  const snapshot: Snapshot = {
    caseId,
    cutoff: Date.UTC(2025, 0, 1) + index * (windowMs + 86400000),
    library: [],
    dismissed: [],
    sequels: [],
    stale: [],
    events: [],
    context: {
      ["Tag: " + setting]: 4,
      ["Tag: " + left]: 2,
      ["Tag: " + right]: 2,
      ["Tag: " + bonus]: strength,
      ["Tag: " + avoid]: -strength,
    },
    candidates,
  };
  return { snapshot, reference: { caseId, clean, conflict } };
}

// References identify the tradeoff for offline comparisons. There are no viewing outcomes.
export function tradeoffScreen() {
  const catalogs = themes.map(catalog);
  const manifest = freeze(catalogs.map(({ snapshot }) => snapshot));
  const references = catalogs.map(({ reference }) => reference);
  // A changed catalog, slot mapping or role assignment starts a new experiment.
  const screen = { manifest, references };
  if (digest(screen) !== "119665b3a90f757296ec873db853da5d38f23e37aefb847fe1689402cadccf7a")
    throw Error("Changed tradeoff screen");
  return screen;
}
