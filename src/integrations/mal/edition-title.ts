// Recognize explicit labels only. Never manufacture an alias from the edition number.
const roman = "i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx".split(" ");
const cardinals =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " ",
  );
// A broad word match would swallow "Season Part" in "Final Season Part: I"
// before the parser could check Part I.
const numberedSuffix = new RegExp(
  String.raw`\b(season|part|cour)(?: | ?[:\p{Pd}] ?)([ivx]+|(?:${cardinals.join("|")})(?!\p{Pd}\p{L}))(?!['’]\p{L})(?=$| ?[\p{P}\p{S}]| (?:season|part|cour) ?(?:\d|[ivx]+\b))`,
  "gu",
);
const ordinals =
  "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(
    " ",
  );

function title(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ");
}

export function matchesEdition(names: string[], aliases: string[], japanese: string) {
  const originals = names.map(title).filter(Boolean);
  const translations = aliases.map(title);
  const exact = originals.some((name) =>
    translations.some((alias) => alias.toLowerCase() === name.toLowerCase()),
  );
  // The Japanese alternate can veto a translation but cannot establish identity.
  return exact && !conflictingEditions([...originals, ...translations, title(japanese)]);
}

function japaneseNumber(value: string) {
  if (/^\d/.test(value)) return value;
  const digits = "〇一二三四五六七八九";
  const [tens, units] = value.split("十");
  if (units === undefined) return String(digits.indexOf(value));
  return String((tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0));
}

const brackets = new Set(["()", "[]", "【】", "〔〕"]);
// Require whole labels in order. Repeated codes like [S1 S2] are ambiguous.
const editionNumber = String.raw` ?\d+(?:\.\d+)?(?: |$)`;
const labelGroup = new RegExp(
  String.raw`^(?:season${editionNumber})?(?:part${editionNumber})?(?:cour${editionNumber})?$`,
);

function numberLabel(text: string, kind: string, value: string) {
  const number = roman.indexOf(value) + 1 || cardinals.indexOf(value) + 1;
  return number ? kind + " " + String(number) : text;
}

function unwrapLabel(text: string, open: string, label: string, close: string) {
  if (!brackets.has(open + close)) return text;
  // The brackets delimit the whole label, even in "Title[S2]12 episodes".
  const full = label
    .replace(/(?<=\S) ?[,、/•·・:] ?(?=\S)/gu, " ")
    .replace(/^s(?=\d{1,2}(?: |$))/, "season ")
    // A bare [PtII] is delimited. Inside a group keep model codes like [S1 PTX].
    .replace(/^pt(?=[ivx]+$)/, "part ")
    .replace(/(?:\bpt\.?|パート) ?(?=\d{1,2}(?: |$))|\bpt(?:\. ?| )(?=[ivx]+(?: |$))/g, "part ")
    .replace(numberedSuffix, numberLabel);
  return labelGroup.test(full) ? " " + full + " " : text;
}

// In mixed labels like "S1 Second Part First Cour", each resolved suffix
// makes the number to its left explicit. There are at most three levels.
function expandLabels(labels: string) {
  for (let level = 0; level < 3; level++) {
    const next = labels
      .replace(/\b(part|cour) ?[:\p{Pd}] ?(?=\d+\b)/gu, "$1 ")
      // Unwrap complete labels before splitting separators so a dangling bracket
      // cannot hide a remake year. Leave model codes and prose inside brackets.
      .replace(/(?<=\S) ?(\p{Ps}) ?([^\p{Ps}\p{Pe}]+?) ?(\p{Pe})/gu, unwrapLabel)
      .replace(/ {2,}/g, " ")
      .trimEnd()
      // A separator before another numbered label can hide a season or part
      // abbreviation. Preserve prose such as "Agent S1 [Part I Remember]".
      .replace(/ ?(?:[,、/•·・] ?\p{Ps}?|\p{Ps}) ?(?=(?:part|cour) ?\d+\b)/gu, " ")
      // Split S1・Pt. I before reading either label, but leave model codes like S1/PTX intact.
      .replace(/(?<=\S (?:s|season ?)\d{1,2}) ?[,、/•·・](?=pt[. ])/gu, " ")
      // A tight hyphen may belong to a model or episode code such as S1-E2.
      .replace(
        /(?<=\S )(?:s(\d{1,2})|pt\.? ?(\d{1,2}|[ivx]+))(?=$| ?:| \p{Pd}|\p{Pd} | \((?:19|20)\d{2}\)|[ \p{Pd}](?:part|cour) ?(?:\d|[ivx]+\b))/gu,
        (_: string, season: string | undefined, part: string) =>
          season ? "season " + season : "part " + part,
      )
      // Only delimited suffixes count. Keep prose and never shorten “Twenty-One” to “Twenty”.
      .replace(numberedSuffix, numberLabel)
      // Parse trailing ordinals after the next part is normalized. Keep "First Season of Snow".
      .replace(
        /\b([a-z]+) (season|part|cour)(?=$| ?[\p{P}\p{S}]| no\. ?\d{1,3}\b| (?:season|part|cour) ?\d)/gu,
        (text: string, ordinal: string, kind: string) => {
          const number = ordinals.indexOf(ordinal) + 1;
          return number ? kind + " " + String(number) : text;
        },
      )
      // Resolve "Second Season #1" as season two before reading standalone suffixes.
      // Keep four-digit years intact. Let the Roman suffix check validate numerals.
      .replace(/\b(season|part|cour) ?(?:#|no\.) ?(\d{1,3})\b/g, "$1 $2")
      // Resolve a final Cour (I) in this pass so Pt. I and S2 each get their own pass.
      .replace(/\b(season|part|cour) ?\( ?([ivx]+) ?\)(?=$| ?\((?:19|20)\d{2}\)$)/, numberLabel)
      .replace(/\b(season|part|cour) ?\( ?(\d{1,3}|[ivx]+) ?\)/g, "$1 $2")
      // Recover the boundary in compact labels such as Season1Part2.
      .replace(/\b(?:(?:season|part|cour) ?\d+){2,}\b/g, (labels) =>
        labels.replace(/(\d)(?=[a-z])/g, "$1 "),
      );
    if (next === labels) break;
    labels = next;
  }
  return labels;
}

// Parse edition labels separately from a trailing episode number or count.
// Keep the full title for exact matching and leave bare numbers and years intact.
const episode = String.raw`(?:\d+ ?(?:episodes?|eps?\.?|話)|(?:episode|ep\.?) ?\d+)`;
const episodeSuffix = new RegExp(
  String.raw`(?: ${episode}| ?(\p{Ps}) ?${episode} ?(\p{Pe}))$`,
  "iu",
);

function editionMarkers(name: string) {
  const numeric = name
    .replace(episodeSuffix, (suffix: string, open?: string, close?: string) =>
      open && close && !brackets.has(open + close) ? suffix : "",
    )
    // Normalize SeasonⅪ before folding case. Leave words such as "Parti" alone.
    .replace(/\b(season|part|cour)([ivx]+)\b/gi, (word: string, kind: string, numeral: string) =>
      numeral === numeral.toUpperCase() ? kind + " " + numeral : word,
    )
    .toLowerCase()
    // Separate attached release labels without treating a half as a numbered part.
    .replace(/(?<=\S)([前後]編|総集編|完結編)/gu, " $1")
    // 2クール目 names the second cour. A duration such as 全2クール gives no position.
    .replace(
      /(?:第\s*)?(\d+(?:\.\d+)?|[一二三四五六七八九十]+)\s*クール目(?=$|[\s\p{P}\p{S}]|第|[前後]半|放送版)/gu,
      "第$1クール",
    )
    // Allow attached half and broadcast labels, but keep 第2期生 and 第1部隊 as nouns.
    .replace(
      /第\s*(\d+(?:\.\d+)?|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*(期|シーズン|部|クール)(?=$|[\s\p{P}\p{S}]|第|[前後]半|放送版|パート\s*\d)/gu,
      (_, digits: string, marker: string) => {
        const kind =
          marker === "期" || marker === "シーズン" ? "season" : marker === "部" ? "part" : "cour";
        return " " + kind + " " + japaneseNumber(digits) + " ";
      },
    )
    // A separate part label can follow 第2期 directly. Keep nouns such as アパート1.
    .replace(/ パート\s*(\d{1,2}(?:\.\d+)?)(?=$|[\s\p{P}\p{S}]|第|[前後]半|放送版)/gu, " part $1 ")
    // Consume 第2シーズン before a numeric subtitle can be mistaken for シーズン3.
    .replace(/シーズン\s*(\d+(?:\.\d+)?)(?=$|[\s\p{P}\p{S}]|第|[前後]半|放送版)/gu, " season $1 ")
    .replace(/\b(\d+(?:\.\d+)?)(?:st|nd|rd|th)(?: ?\p{Pd})? ?(season|part|cour)\b/gu, "$2 $1");
  return expandLabels(numeric);
}

function withoutEdition(name: string) {
  return name
    .trimEnd()
    .replace(/(?:(?: | ?[:\p{Pd}] ?)(?:season|part|cour)(?: ?[:\p{Pd}])? ?\d+(?:\.\d+)?)+$/u, "");
}

// An exact translation cannot overrule an explicit conflicting edition in another title.
function conflictingEditions(names: string[]) {
  const numbers = new Map<string, number>();
  for (const name of names) {
    // A shared translation can also mask two remakes with the same base title.
    // Allow edition labels on either side of a year, but keep unrelated numeric subtitles.
    const normalized = editionMarkers(name);
    const remake = /^(.+?)\s*\(\s*((?:19|20)\d{2})\s*\)$/u.exec(withoutEdition(normalized));
    if (remake?.[1] && remake[2]) {
      const key = "year:" + withoutEdition(remake[1]);
      const year = Number(remake[2]);
      if (numbers.has(key) && numbers.get(key) !== year) return true;
      numbers.set(key, year);
    }
    for (const [, kind, digits] of normalized.matchAll(
      /\b(season|part|cour)(?: ?[:\p{Pd}])? ?(\d+(?:\.\d+)?)\b/gu,
    )) {
      if (!kind || !digits) continue;
      const number = Number(digits);
      if (numbers.has(kind) && numbers.get(kind) !== number) return true;
      numbers.set(kind, number);
    }
  }
  return false;
}
