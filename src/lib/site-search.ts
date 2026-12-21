export function siteSearch(
  domain: string,
  target: { title: string; season?: number | undefined; episode?: number | undefined },
) {
  const url = new URL("https://www.google.com/search");
  const phrase = target.title.replace(/["\s]+/g, " ").trim();
  const coordinates =
    target.season && target.episode
      ? ' "season ' + String(target.season) + '" "episode ' + String(target.episode) + '"'
      : "";
  url.searchParams.set("q", "site:" + domain + ' "' + phrase + '"' + coordinates);
  return url.href;
}
