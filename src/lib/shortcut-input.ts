// User-entered websites are origins only. The server also checks the resolved address.
export function siteOrigin(raw: string): string | null {
  const input = raw.trim();
  if (!input || input.length > 300 || /[\\@?#\s]/.test(input)) return null;
  const url = URL.parse(input.includes("://") ? input : "https://" + input);
  if (url?.protocol !== "https:" || url.port || url.pathname !== "/") return null;
  const labels = url.hostname.split(".");
  if (
    labels.length < 2 ||
    url.hostname.length > 253 ||
    labels.some((label) => !/^([a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/.test(label))
  )
    return null;
  if (/\.(?:\d+|local|internal|localhost|lan|home|onion)$/.test(url.hostname)) return null;
  return url.origin;
}

const keyPattern =
  /^(?:q|s|k|kw|keyword|keywords|query|term|text|search|search_query|searchTerm|search_text|search_txt|searchword|searchString|search_keyword|search-keyword|wd|title|name|filter|value|word|find|search_keywords|search_api_fulltext|fulltext|searchKey|searchValue|searchText)$/i;

export function learnSearch(origin: string, sample: string): string | null {
  if (sample.length > 2048 || siteOrigin(origin) !== origin) return null;
  const url = URL.parse(sample);
  if (url?.origin !== origin || url.protocol !== "https:" || url.username || url.password)
    return null;
  // Keep one query field and a short routing path. Never store additional parameters.
  const parts = url.pathname.split("/");
  if (
    url.pathname.length > 160 ||
    parts.length > 8 ||
    parts.some(
      (part) =>
        !/^[a-z_.-]{0,32}$/i.test(part) ||
        /(?:^|[_.-])(?:auth|users?|members?|profiles?|accounts?|tokens?|session|private|login|password|key|secret|credentials?|oauth)(?:$|[_.-])/i.test(
          part,
        ),
    )
  )
    return null;
  const markers = [...url.searchParams].filter(([, value]) =>
    /^(?:celboundtest|\{query\})$/i.test(value),
  );
  const key = markers[0]?.[0];
  if (
    markers.length !== 1 ||
    !key ||
    !keyPattern.test(key) ||
    url.searchParams.getAll(key).length !== 1
  )
    return null;
  const template = origin + url.pathname + "?" + key + "={query}";
  return template.length <= 300 ? template : null;
}
