import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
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
    const router = getRouter();
    router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
    await router.load();

    const html = renderToString(<RouterProvider router={router} />);

    expect(html).toContain('<h1 tabindex="-1">Up Next</h1>');
    expect(html).toContain("Start your library");
    expect(html).toContain("TMDB");
    expect(html.match(/<main\b/g)).toHaveLength(1);
    expect(html).toContain('<html lang="en">');
  });
});
