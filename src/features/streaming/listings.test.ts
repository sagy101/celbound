import { expect, it } from "vitest";
import { regionalListings } from "./listings";
import { providersSchema } from "../../integrations/tmdb/schemas";
import providers from "../../../tests/fixtures/tmdb/providers.json";

it("keeps offers by country and purchase type with Crunchyroll first", () => {
  const items = regionalListings(95162001, providersSchema.parse(providers));
  expect(items.US?.offers).toMatchObject([
    { label: "Subscription", services: ["Alder Kite", "Cinderbox", "Lumen Loom", "Orchard Pass"] },
    { label: "Free", services: ["Alder Kite", "Alder Kite Open"] },
    { label: "Buy", services: ["Bell Pier", "Cove Shelf", "Kettle Reel", "Oarlock", "Plover Box"] },
  ]);
  const service = (name: string, id: number) => ({
    provider_id: id,
    provider_name: name,
    logo_path: null,
  });
  const stream = regionalListings(2, {
    id: 2,
    results: {
      IL: {
        link: "https://www.themoviedb.org/tv/2/watch?locale=IL",
        flatrate: [service("Netflix", 1), service("Crunchyroll", 2), service("Netflix", 1)],
      },
    },
  });
  expect(stream.IL?.offers).toEqual([
    {
      label: "Subscription",
      services: ["Crunchyroll", "Netflix"],
      providers: [
        { id: 2, name: "Crunchyroll", logo: null },
        { id: 1, name: "Netflix", logo: null },
      ],
    },
  ]);
  expect(stream.US).toBeUndefined();
});

const guide = "https://www.themoviedb.org/tv/2-blue-station/watch?locale=IL";
const provider = { provider_id: 11, provider_name: "Prime Video", logo_path: "/prime.png" };
it("retains provider identities across namesakes, add-ons and separate paid offers", () => {
  const listing = regionalListings(
    2,
    providersSchema.parse({
      id: 2,
      results: {
        IL: {
          link: guide,
          flatrate: [
            provider,
            { ...provider, provider_id: 12 },
            {
              ...provider,
              provider_name: "Prime Video Channel",
              provider_id: 14,
              logo_path: "//unsafe.example/logo.jpg",
            },
            provider,
          ],
          rent: [provider],
        },
      },
    }),
  );
  expect(listing.IL?.link).toBe(guide);
  expect(listing.IL?.offers[0]?.providers).toEqual([
    { id: 11, name: "Prime Video", logo: "https://image.tmdb.org/t/p/w92/prime.png" },
    { id: 12, name: "Prime Video", logo: "https://image.tmdb.org/t/p/w92/prime.png" },
    { id: 14, name: "Prime Video Channel", logo: null },
  ]);
  expect(listing.IL?.offers[1]).toMatchObject({ label: "Rent", providers: [{ id: 11 }] });
});

it.each([
  guide.replace("2-blue", "23-blue"),
  guide.replace("locale=IL", "locale=US"),
  guide.replace("?locale=IL", ""),
  guide + "&locale=US",
  guide + "&redirect=https://other.example",
  guide + "#other",
  guide.replace("www.", "user@www."),
  guide.replace("blue-station", "blue%2Fstation"),
  guide.replace("/tv/", "/movie/"),
  guide.replace("/watch", "/watch/../watch"),
  guide.replace("www.themoviedb.org", "example.org"),
])("omits offers attached to an unverified guide %s", (link) => {
  const listing = regionalListings(2, { id: 2, results: { IL: { link, flatrate: [provider] } } });
  expect(listing.IL).toBeUndefined();
});

it("rejects a different show and ignores malformed regions or off-site links", () => {
  expect(() => regionalListings(3, { id: 2, results: {} })).toThrow(/different/);
  expect(
    regionalListings(2, {
      id: 2,
      results: {
        IL: { link: "https://other.example.org/" },
        XXX: { link: "https://www.themoviedb.org/tv/2/watch" },
      },
    }),
  ).toEqual({});
});

it.each([true, false])("withholds an ambiguous provider ID in either order · %s", (reverse) => {
  const rows = [
    { provider_id: 8, provider_name: "Netflix" },
    { provider_id: 8, provider_name: "Crunchyroll" },
    provider,
  ];
  const listings = regionalListings(2, {
    id: 2,
    results: { IL: { link: guide, flatrate: reverse ? rows.reverse() : rows } },
  });
  expect(listings.IL?.offers[0]?.services).toEqual(["Prime Video"]);
});
