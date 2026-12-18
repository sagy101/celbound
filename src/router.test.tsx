import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { getRouter } from "./router";

vi.mock("./features/up-next/commands", () => ({
  homeFeed: () =>
    Promise.resolve({
      catalogConfigured: false,
      empty: true,
      queue: [],
      arrivals: [],
      upcoming: [],
    }),
}));
describe("router", () => {
  it("renders the empty library inside the root document at /", async () => {
    vi.stubEnv("CELBOUND_CINEMA", undefined);
    vi.stubEnv("APP_VERSION", 'preview & "trial"');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const router = getRouter();
    router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
    await router.load();

    const html = renderToString(<RouterProvider router={router} />);

    expect(html).toContain('<h1 tabindex="-1">Up Next</h1>');
    expect(html).toContain("Start your library");
    expect(html).toContain("TMDB");
    expect(html.match(/<main\b/g)).toHaveLength(1);
    const root = /<html\b[^>]*>/.exec(html)?.[0];
    expect(root).not.toContain("data-cinema");
    expect(root).toContain(' lang="en"');
    expect(root).toContain(' data-app-version="preview &amp; &quot;trial&quot;"');
  });
});
