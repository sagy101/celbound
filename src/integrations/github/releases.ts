import { z } from "zod";

const releases = z
  .array(
    z.object({
      tag_name: z.string(),
      draft: z.boolean(),
      prerelease: z.boolean(),
      published_at: z.iso.datetime().nullable(),
      html_url: z.string(),
      body: z.string().nullish(),
    }),
  )
  .max(100);

export async function fetchReleases() {
  try {
    const response = await fetch(
      "https://api.github.com/repos/sagy101/celbound/releases?per_page=100",
      {
        headers: { Accept: "application/vnd.github+json" },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!response.ok) return null;
    return releases.safeParse(await response.json()).data ?? null;
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || error instanceof DOMException)
      return null;
    throw error;
  }
}
