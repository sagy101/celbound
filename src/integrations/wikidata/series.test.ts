import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { seriesDestinations as destinations } from "./series";

function seriesDestinations(id: number, qid: string) {
  return destinations(id, () => Promise.resolve(qid));
}

const contact = "https://support.example.test/series/contact";
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  request.mockReset();
  vi.stubEnv("WIKIDATA_CONTACT_URL", contact);
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function statement(property: string, value: string) {
  return {
    type: "statement",
    rank: "normal",
    mainsnak: {
      property,
      datatype: "external-id",
      snaktype: "value",
      datavalue: { type: "string", value },
    },
  };
}
const tv = statement("P4983", "42");
const netflix = statement("P1874", "81234567");
const prime = statement("P14440", "0ABCDEFGHIJKLMNOPQRSTUVWXY");
const crunchyroll = statement("P11330", "GR1234567");
const claims = { P4983: [tv], P1874: [netflix], P14440: [prime], P11330: [crunchyroll] };
const item = { type: "item", id: "Q123", claims };
const urls = {
  8: "https://www.netflix.com/title/81234567",
  119: "https://www.primevideo.com/detail/0ABCDEFGHIJKLMNOPQRSTUVWXY",
  283: "https://www.crunchyroll.com/series/GR1234567",
};
function reply(overrides: Record<string, object>) {
  request.mockResolvedValueOnce(
    Response.json({ entities: { Q123: { ...item, claims: { ...claims, ...overrides } } } }),
  );
  return seriesDestinations(42, "Q123");
}

it("requests one public entity with a deadline and formats only the three series IDs", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  await expect(
    reply({
      P1874: [{ ...netflix, rank: "preferred", url: "https://untrusted.invalid/" }],
      P8055: [statement("P8055", "B000000000")],
      P856: [statement("P856", "https://untrusted.invalid/")],
    }),
  ).resolves.toEqual(urls);
  expect(request).toHaveBeenCalledOnce();
  const [url, options] = request.mock.calls[0] ?? [];
  expect(url).toBe("https://www.wikidata.org/wiki/Special:EntityData/Q123.json");
  expect(options?.redirect).toBe("error");
  expect(timeout).toHaveBeenCalledWith(3500);
  expect(options?.signal).toBe(timeout.mock.results[0]?.value);
  const headers = new Headers(options?.headers);
  expect([...headers.keys()]).toEqual(["accept", "user-agent"]);
  expect(headers.get("user-agent")).toBe(`CelboundSeriesLinks/1.0 (${contact})`);
});

it.each(["q1", "Q0", "Q01", "Q12/other", "Q1?", "Q1\n", " Q1", "Q1#", "Q" + "1".repeat(30)])(
  "rejects invalid QID %j before fetching",
  async (qid) => {
    await expect(seriesDestinations(42, qid)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  },
);
it("rejects an invalid TV ID before fetching", async () => {
  await expect(seriesDestinations(0, "Q123")).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  { Q999: item },
  { Q123: { ...item, id: "Q999" } },
  { Q123: item, Q999: item },
  { Q123: { ...item, type: "property" } },
  { Q123: { ...item, redirect: "Q999" } },
])("rejects a different entity or ambiguous response %#", async (entities) => {
  request.mockResolvedValueOnce(Response.json({ entities }));
  await expect(seriesDestinations(42, "Q123")).rejects.toThrow();
});

it("rejects redirect metadata even when the entity echoes the requested key", async () => {
  request.mockResolvedValueOnce(
    Response.json({ redirects: [{ from: "Q123", to: "Q999" }], entities: { Q123: item } }),
  );
  await expect(seriesDestinations(42, "Q123")).rejects.toThrow();
});

it("withholds all providers without a TV ID", async () => {
  request.mockResolvedValueOnce(
    Response.json({ entities: { Q123: { ...item, claims: { P1874: [netflix] } } } }),
  );
  await expect(seriesDestinations(42, "Q123")).resolves.toEqual({});
});

it("propagates transport, HTTP, decoding and schema failures", async () => {
  request
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response("malformed"))
    .mockResolvedValueOnce(Response.json({ entities: { Q123: { ...item, claims: null } } }));
  await expect(seriesDestinations(42, "Q123")).rejects.toThrow("offline");
  await expect(seriesDestinations(42, "Q123")).rejects.toThrow(/429/);
  await expect(seriesDestinations(42, "Q123")).rejects.toThrow();
  await expect(seriesDestinations(42, "Q123")).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(4);
});

it.each(
  [
    [],
    [statement("P4983", "042")],
    [statement("P4983", "43")],
    [statement("P4983", "42"), statement("P4983", "43")],
    [tv, tv],
    [statement("P4947", "42")],
    [{ ...tv, qualifiers: { P580: [] } }],
    [{ ...tv, rank: "deprecated" }],
    [{ ...tv, "qualifiers-order": ["P17"] }],
  ].map((rows) => ({ rows })),
)("requires one current unqualified TV round trip %#", async ({ rows }) => {
  await expect(reply({ P4983: rows })).resolves.toEqual({});
});

it.each(
  [
    [netflix, statement("P1874", "81234568")],
    [{ ...netflix, qualifiers: { P17: [{}] } }],
    [{ ...netflix, rank: "deprecated" }],
    [{ ...netflix, mainsnak: { ...netflix.mainsnak, snaktype: "novalue" } }],
    [{ ...netflix, mainsnak: { ...netflix.mainsnak, datatype: "url" } }],
    [statement("P1874", "81234567/a")],
    [statement("P1874", "81234")],
    [statement("P1874", "123456789")],
  ].map((rows) => ({ rows })),
)("omits only the unsafe provider %#", async ({ rows }) => {
  await expect(reply({ P1874: rows })).resolves.toEqual({ 119: urls[119], 283: urls[283] });
});
it("rejects US ASIN, title slugs, and unsafe characters as provider IDs", async () => {
  await expect(
    reply({
      P14440: [statement("P14440", "B000000000")],
      P11330: [statement("P11330", "GR1234567/slug")],
    }),
  ).resolves.toEqual({ 8: urls[8] });
  await expect(
    reply({
      P14440: [statement("P14440", "0ABCDEFGHIJKLMNOPQRSTUVWX?")],
      P11330: [statement("P11330", "GR123456#")],
    }),
  ).resolves.toEqual({ 8: urls[8] });
});
it("keeps older six-digit titles and ten-character series identifiers", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      entities: {
        Q123: {
          ...item,
          claims: {
            P4983: [tv],
            P1874: [statement("P1874", "123456")],
            P11330: [statement("P11330", "GR12345678")],
          },
        },
      },
    }),
  );
  await expect(seriesDestinations(42, "Q123")).resolves.toEqual({
    8: "https://www.netflix.com/title/123456",
    283: "https://www.crunchyroll.com/series/GR12345678",
  });
});

it.each([undefined, ""])("leaves direct links off without a contact %#", async (value) => {
  vi.stubEnv("WIKIDATA_CONTACT_URL", value);
  const getEntity = vi.fn(() => Promise.resolve("Q123"));
  await expect(destinations(42, getEntity)).resolves.toEqual({});
  expect(getEntity).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  "http://support.example.test/project",
  "https://user:secret@support.example.test/project",
  "https://support.example.test/?token=secret",
  "https://support.example.test/#secret",
  "https://support.example.test:8443/project",
  "https://support.example.test/%0D%0A",
  "https://support.example.test/project) (injection",
  "https://support.example.test/\nnext",
  "https://support.example.test/../private",
  "https://127.0.0.1/project",
  "https://localhost/project",
  "https://support.example.test/\r",
  "https://support.example.test/\taccount",
  "https://service.localhost/project",
  "https://support.example.test/" + "x".repeat(256),
])("rejects unsafe contact %# without exposing it or querying Wikidata", async (value) => {
  vi.stubEnv("WIKIDATA_CONTACT_URL", value);
  const getEntity = vi.fn(() => Promise.resolve("Q123"));
  await expect(destinations(42, getEntity)).rejects.toThrow(/^Invalid WIKIDATA_CONTACT_URL$/);
  expect(getEntity).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("requires a known entity for the requested series", async () => {
  const getEntity = vi.fn(() => Promise.resolve(null));
  await expect(destinations(42, getEntity)).resolves.toEqual({});
  expect(getEntity).toHaveBeenCalledWith(42);
  expect(request).not.toHaveBeenCalled();
});
