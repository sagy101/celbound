import { providers } from "./providers";
import { z } from "zod";

// This address goes in a public HTTP header. Accept only a plain project URL.
const contactPage = z
  .string()
  .max(256)
  .regex(/^https:\/\/[a-zA-Z0-9.-]+(?:\/[a-zA-Z0-9._~/-]*)?$/)
  .refine((value) => !/\/(?:\.|\.\.)(?:\/|$)/.test(value))
  .refine(
    (value) =>
      !/^https:\/\/[^/]*\.(?:localhost|local|internal|lan|home\.arpa)(?:\/|$)/i.test(value),
  )
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain }));

const statements = z.array(z.json()).optional();
const responseSchema = z.object({
  redirects: z.never().optional(),
  entities: z.record(
    z.string(),
    z.object({
      id: z.string(),
      type: z.literal("item"),
      redirect: z.never().optional(),
      claims: z.object({
        P4983: statements,
        P1874: statements,
        P14440: statements,
        P11330: statements,
      }),
    }),
  ),
});
const identifier = z.object({
  type: z.literal("statement"),
  rank: z.enum(["normal", "preferred"]),
  qualifiers: z.strictObject({}).optional(),
  "qualifiers-order": z.array(z.never()).optional(),
  mainsnak: z.object({
    property: z.string(),
    datatype: z.literal("external-id"),
    snaktype: z.literal("value"),
    datavalue: z.object({ type: z.literal("string"), value: z.string() }),
  }),
});

type Claims = z.infer<typeof responseSchema>["entities"][string]["claims"];

// Never promote one of several statements, even if only one looks usable.
function single(claims: Claims, property: keyof Claims) {
  const rows = claims[property];
  if (rows?.length !== 1) return;
  const parsed = identifier.safeParse(rows[0]);
  if (parsed.success && parsed.data.mainsnak.property === property)
    return parsed.data.mainsnak.datavalue.value;
}

// A series identity carries no regional rights. The caller checks each local offer.
export async function seriesDestinations(
  id: number,
  getEntity: (id: number) => Promise<string | null>,
): Promise<Partial<Record<number, string>>> {
  z.int().positive().parse(id);
  const contact = process.env.WIKIDATA_CONTACT_URL;
  if (!contact) return {};
  if (!contactPage.safeParse(contact).success) throw Error("Invalid WIKIDATA_CONTACT_URL");
  const qid = await getEntity(id);
  if (qid === null) return {};
  z.string()
    .regex(/^Q[1-9]\d{0,15}$/)
    .parse(qid);
  const response = await fetch(
    "https://www.wikidata.org/wiki/Special:EntityData/" + qid + ".json",
    {
      headers: {
        Accept: "application/json",
        "User-Agent": `CelboundSeriesLinks/1.0 (${contact})`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    },
  );
  if (!response.ok) throw new Error("Wikidata returned HTTP " + String(response.status));
  const { entities } = responseSchema.parse(await response.json());
  const item = entities[qid];
  if (Object.keys(entities).length !== 1 || item?.id !== qid)
    throw new Error("Wikidata returned a different series.");
  const destinations: Partial<Record<number, string>> = {};
  if (single(item.claims, "P4983") !== String(id)) return destinations;
  for (const [provider, , property, format, base] of providers) {
    const value = single(item.claims, property);
    if (value && format.test(value)) destinations[provider] = base + value;
  }
  return destinations;
}
