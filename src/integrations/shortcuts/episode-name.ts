// Ignore clear episode-number prefixes. Preserve numbers in titles
// such as "86" or "100 Days" that have no numbering separator.
const leader =
  /^(?:(?:s(?:eason)?\s*\d+\s*)?e(?:p(?:isode)?)?\.?\s*#?\d+|\d+x\d+|第[零〇一二三四五六七八九十百千\d]+[話话回]|#?\d+(?=\s*[-.:]))[\s\p{P}\p{S}]+/u;
const generic =
  /^(?:pilot|premiere|finale|final|season finale|series finale|the (?:beginning|end)|untitled|unknown|t ?b ?[ad]|to be (?:announced|determined)|specials?|recap|trailer|ova|oad|bonus|extra|最終回|最終話|総集編|(?:タイトル)?未定|特別編|第[零〇一二三四五六七八九十百千\d]+[話话回])(?:\s*[\dixv]+)?$/u;
const placeholder =
  /^(?:(?:s|season|series|시즌) ?\d*(?: |$)|coming soon|unannounced|opening|ending|title pending|a new beginning|summary|番外編|始まり|(?:recap|final|pilot|untitled) episode$)/u;
const ordinal =
  /^(?:(?:season \d+ )?(?:part|chapter|phase|episode|ep|chapitre|épisode|episodio|episódio|capítulo|folge|эпизод|серия|حلقة)(?: |$)|(?:first|last|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) (?:part|episode|chapter)$|エピソード)/u;

export function hasEpisodePrefix(value: string) {
  return leader.test(value.normalize("NFKC").toLowerCase().trim());
}

export function plainEpisodeName(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(leader, "")
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
}

export function normalizeEpisodeName(value: string) {
  const key = plainEpisodeName(value);
  if (
    !key ||
    generic.test(key) ||
    placeholder.test(key) ||
    ordinal.test(key) ||
    /^(?:\d+x\d+|s\d+e\d+)$/u.test(key)
  )
    return "";
  const letters = key.match(/\p{L}/gu)?.length ?? 0;
  return letters >= (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(key) ? 3 : 5)
    ? key
    : "";
}
