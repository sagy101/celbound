import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPublic } from "./http";
import { chooseForm } from "./choose-form";
import { detectSite } from "./detect";

vi.mock("./http", () => ({ readPublic: vi.fn() }));
vi.mock("./choose-form", () => ({ chooseForm: vi.fn() }));

const site = "https://lantern.example";
const signal = new AbortController().signal;
const template = site + "/find?q={query}";
const search = '<form role="search" action="/find"><input type="search" name="q"></form>';

function home(html: string, icon?: Uint8Array) {
  vi.mocked(readPublic).mockImplementation((url, _, kind) =>
    Promise.resolve(
      kind === "html"
        ? { url: site + "/", bytes: Buffer.from(html), type: "text/html" }
        : icon
          ? { url, bytes: icon, type: "image/png" }
          : null,
    ),
  );
}

afterEach(() => vi.resetAllMocks());

const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

// Reduced shapes from public anime viewing pages. Labels, hosts and assets are invented.
describe("Anonymized viewing pages", () => {
  it("finds a search in a website graph without forms", async () => {
    home(`<title>Home | Ink Reel</title>
      <link rel="icon" href="//assets.example/stamp.png" sizes="32x32">
      <script type="application/ld+json">{"@graph":[
        {"@type":"WebSite","potentialAction":[{"@type":"SearchAction","target":"${site}/?s={search_term_string}"}]},
        {"@type":"WebPage"}]}
      </script>`);
    expect(await detectSite(site, signal, true)).toMatchObject({
      name: "Ink Reel",
      status: "detected",
      search: site + "/?s={query}",
    });
    expect(chooseForm).not.toHaveBeenCalled();
    expect(vi.mocked(readPublic).mock.calls.map((args) => args[0])).toEqual([
      site + "/",
      site + "/favicon.ico",
    ]);
  });

  it("reconciles matching search metadata and GET form beside a mailing list", async () => {
    home(`<script type="application/ld+json">{"@graph":[{"@type":"WebSite","potentialAction":[
      {"@type":"SearchAction","target":"${site}/?s={search_term_string}"}]}]}</script>
      <form method="post"><input type="email" name="contact"><input type="text" name="note"></form>
      <form role="search" method="get" action="${site}/"><input type="search" name="s"></form>`);
    expect(await detectSite(site, signal, true)).toMatchObject({
      status: "detected",
      search: site + "/?s={query}",
    });
    expect(chooseForm).not.toHaveBeenCalled();
  });

  it("leaves a script shell with only a site name editable", async () => {
    home(`<meta property="og:site_name" content="Ink Reel">
      <title>Ink Reel: Stories in motion</title>
      <link rel="shortcut icon" type="image/x-icon" href="https://assets.example/art.png?version=3">`);
    const info = await detectSite(site, signal, true);
    expect(info).toMatchObject({ name: "Ink Reel", status: "manual" });
    expect(vi.mocked(readPublic).mock.calls.map((args) => args[0])).toEqual([
      site + "/",
      site + "/favicon.ico",
    ]);
    expect(info.search).toBeUndefined();
    expect(chooseForm).not.toHaveBeenCalled();
  });

  it("declines a search action for another site", async () => {
    home(`<meta property="og:site_name" content="Ink Reel">
      <script type="application/ld+json">{"@type":"WebSite","potentialAction":{
        "@type":"SearchAction","target":"https://other.example/search?q={search_term_string}"}}</script>`);
    const info = await detectSite(site, signal, true);
    expect(info.status).toBe("manual");
    expect(info.search).toBeUndefined();
    expect(chooseForm).not.toHaveBeenCalled();
  });

  it("recognizes a localized title and selects a local PNG touch icon", async () => {
    home(
      `<title>紙の庭｜新しい物語</title>
      <link rel="icon" href="/favicon.ico" type="image/x-icon">
      <link rel="icon" href="/art.svg?tag=4" type="image/svg+xml">
      <link rel="apple-touch-icon" href="/stamp.png?version=2" type="image/png">`,
      pixel,
    );
    const info = await detectSite(site, signal, false);
    expect(info).toMatchObject({ name: "紙の庭", status: "manual" });
    expect(info.icon).toBe("data:image/png;base64," + pixel.toString("base64"));
    expect(vi.mocked(readPublic).mock.calls.map((args) => args[0])).toEqual([
      site + "/",
      site + "/stamp.png",
    ]);
  });
});

describe("Synthetic edge and safety controls", () => {
  it("detects one GET search, ignoring duplicate mobile markup and hidden inputs", async () => {
    home(`<meta property=og:site_name content="Paper &amp; Ink">
    <title>Offers</title>${search}
    <form action="find?session=discard" method="GET">
      <input type="hidden" name="token" value="discard">
      <input name="q" placeholder="Search titles">
    </form>`);
    expect(await detectSite(site, signal, true)).toMatchObject({
      status: "detected",
      origin: site,
      name: "Paper & Ink",
      search: template,
    });
    expect(chooseForm).not.toHaveBeenCalled();
    expect(vi.mocked(readPublic).mock.calls.map((args) => args[0])).toEqual([
      site + "/",
      site + "/favicon.ico",
    ]);
  });

  it("honors relative actions and trims a safe display name from the title", async () => {
    home(
      '<title>Paper Mill | Browse</title><base href="/shows/"><form action="search"><input name="s"></form>',
    );
    expect(await detectSite(site, signal, false)).toMatchObject({
      name: "Paper Mill",
      search: site + "/shows/search?s={query}",
    });
  });

  it.each([
    ["Home | Paper Mill", "Paper Mill"],
    ["Welcome", "lantern.example"],
    ["Thank you!", "lantern.example"],
  ])("skips generic page headings in %s", async (heading, expected) => {
    home("<title>" + heading + "</title>");
    expect((await detectSite(site, signal, false)).name).toBe(expected);
  });

  it("ignores the title of a decorative graphic", async () => {
    home("<svg><title>Clock</title></svg>");
    expect((await detectSite(site, signal, false)).name).toBe("lantern.example");
  });

  it("uses the document URL when no form action is provided", async () => {
    home('<base href="/assets/"><form><input name="q"></form>');
    expect((await detectSite(site, signal, false)).search).toBe(site + "/?q={query}");
  });

  it("recognizes a structured search action without sending any page text", async () => {
    home(`<script type="application/ld+json">
    {"@type":"WebSite","potentialAction":{"@type":"SearchAction","target":{"urlTemplate":"${site}/find?q={search_term_string}"}}}
  </script>`);
    expect(await detectSite(site, signal, true)).toMatchObject({
      search: template,
      status: "detected",
    });
    expect(chooseForm).not.toHaveBeenCalled();
  });

  it.each([
    '<form method="post" action="/find"><input type="search" name="q"></form>',
    '<form action="/find"><input name="q"><input type="password"></form>',
    '<form action="/find"><input type="hidden" name="q"></form>',
    '<form action="/find"><input name="q"><input name="query"></form>',
    '<form action="/signin"><input name="account"></form>',
    '<form action="https://other.example/find"><input name="q"></form>',
    '<base href="https://other.example/">' + search,
    '<form action="https://viewer@lantern.example/find"><input name="q"></form>',
    '<form action="/find"><input type="search" name="q" disabled></form>',
    "<template>" + search + "</template>",
  ])("leaves unsupported markup for manual entry · %s", async (markup) => {
    home(markup);
    const info = await detectSite(site, signal, true);
    expect(info.status).toBe("manual");
    expect(info.search).toBeUndefined();
    expect(chooseForm).not.toHaveBeenCalled();
  });

  it("only asks for help on demand, sending fixed vocabulary and accepting an index only", async () => {
    home(
      "<title>Private title</title>" +
        search +
        '<form action="/catalog/search"><input name="keywords" placeholder="Private hint"></form>',
    );
    expect(await detectSite(site, signal, false)).toMatchObject({
      status: "manual",
      canAssist: true,
    });
    expect(chooseForm).not.toHaveBeenCalled();
    vi.mocked(chooseForm).mockResolvedValueOnce(1).mockResolvedValueOnce(3);
    expect(await detectSite(site, signal, true)).toMatchObject({
      search: site + "/catalog/search?keywords={query}",
      status: "assisted",
    });
    const hints = vi.mocked(chooseForm).mock.calls[0]?.[0];
    expect(hints).toHaveLength(2);
    expect(JSON.stringify(hints)).not.toMatch(/private|catalog|lantern|https|[<>/]/i);
    expect((await detectSite(site, signal, true)).status).toBe("manual");
  });

  it("keeps an unavailable host editable and never asks for paid help", async () => {
    vi.mocked(readPublic).mockResolvedValue(null);
    expect(await detectSite(site, signal, true)).toMatchObject({
      origin: site,
      status: "unavailable",
      name: "lantern.example",
    });
    expect(readPublic).toHaveBeenCalledTimes(1);
    expect(chooseForm).not.toHaveBeenCalled();
  });

  it("accepts local PNG icons and never loads off-site links", async () => {
    home(
      '<link rel="icon" href="https://other.example/a.png"><link rel="shortcut icon" href="/ink.png?key=discard">',
      pixel,
    );
    expect((await detectSite(site, signal, false)).icon).toBe(
      "data:image/png;base64," + pixel.toString("base64"),
    );
    expect(vi.mocked(readPublic).mock.calls.map((args) => args[0])).toEqual([
      site + "/",
      site + "/ink.png",
    ]);
  });

  it("prefers a declared PNG and drops its text metadata", async () => {
    const metadata = Buffer.from("tEXtname\x00private");
    const size = Buffer.alloc(4);
    size.writeUInt32BE(metadata.length - 4);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(metadata));
    home(
      '<link rel="icon" href="/favicon.ico"><link rel="icon" type="image/png" href="/stamp">',
      Buffer.concat([pixel.subarray(0, 33), size, metadata, checksum, pixel.subarray(33)]),
    );
    expect((await detectSite(site, signal, false)).icon).toBe(
      "data:image/png;base64," + pixel.toString("base64"),
    );
    expect(vi.mocked(readPublic).mock.calls.map((args) => args[0])).toEqual([
      site + "/",
      site + "/stamp",
    ]);
  });

  it("extracts a PNG from the conventional icon container", async () => {
    const header = Buffer.alloc(22);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(1, 4);
    header.writeUInt32LE(pixel.length, 14);
    header.writeUInt32LE(header.length, 18);
    home(search, Buffer.concat([header, pixel]));
    expect((await detectSite(site, signal, false)).icon).toBe(
      "data:image/png;base64," + pixel.toString("base64"),
    );
  });

  it.each([
    Buffer.from("<svg></svg>"),
    pixel.subarray(0, 25),
    Buffer.from(pixel).fill(0, 29, 33),
    Buffer.concat([pixel, Buffer.alloc(19000)]),
  ])("drops unsafe or oversized icons without losing search", async (bytes) => {
    home(search, bytes);
    const info = await detectSite(site, signal, false);
    expect(info.icon).toBeUndefined();
    expect(info.search).toBe(template);
  });

  it("declines identical hints, excessive forms and canceled assistance", async () => {
    home(search + search.replace("/find", "/other/find"));
    expect((await detectSite(site, signal, true)).status).toBe("manual");
    const keys = ["q", "s", "query", "keyword", "keywords", "search", "word"];
    const forms = keys.map((key) => search.replace('name="q"', 'name="' + key + '"'));
    home(forms.slice(0, 6).join(""));
    expect((await detectSite(site, signal, false)).canAssist).toBe(true);
    home(forms.join(""));
    expect(await detectSite(site, signal, true)).toMatchObject({
      status: "manual",
      canAssist: false,
    });
    home(search + '<form action="/search"><input type="text" name="q"></form>');
    expect((await detectSite(site, AbortSignal.abort(), true)).status).toBe("unavailable");
    expect(chooseForm).not.toHaveBeenCalled();
  });
});

it("recognizes a dollar-prefixed search placeholder in public service metadata", async () => {
  home(
    '<script type="application/ld+json">{"@type":"WebSite","potentialAction":{"@type":"SearchAction","target":"/find?q=${search_term_string}"}}</script>',
  );
  expect((await detectSite(site, signal, false)).search).toBe(template);
});
