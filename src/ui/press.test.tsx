import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Shell } from "./shell";
import { ContinueWatching, UpcomingRow, UndoToast, type ReadyEpisode } from "./episodes";
const episode: ReadyEpisode = {
  id: "1",
  show: "Severance",
  title: "The After Hours",
  season: 2,
  episode: 3,
  stock: "cyan",
  stillUrl: null,
  airDate: "Fri 11 Dec",
  watched: 2,
  total: 10,
  ready: 1,
};
describe("weekly issue", () => {
  it("identifies the active destination and links all four sections and search", () => {
    const html = renderToStaticMarkup(
      <Shell path="/discover" date="2026-12-13">
        <p>Child</p>
      </Shell>,
    );
    for (const url of ["/", "/library", "/discover", "/calendar", "/search"])
      expect(html).toContain('href="' + url + '"');
    expect(html).toMatch(/href="\/discover" aria-current="page"/);
    expect(html).toContain("Child");
    expect(html).toContain("13 Dec");
    expect(html).not.toContain('href="/sync"');
  });
  it("leaves the login form outside the navigation", () => {
    expect(
      renderToStaticMarkup(
        <Shell path="/login" date="2026-12-13">
          Login
        </Shell>,
      ),
    ).toBe("Login");
  });
  it("identifies the episode, available count, season progress, and air date", () => {
    const html = renderToStaticMarkup(
      <ContinueWatching episodes={[episode]} onWatch={() => undefined} />,
    );
    for (const label of [
      "Mark Severance season 2 episode 3 watched",
      "1 ready",
      "2 / 10 watched",
      "Fri 11 Dec",
      "The After Hours",
    ])
      expect(html).toContain(label);
    expect(html).not.toContain("Crunchyroll");
  });
  it("shows supplied episode artwork and marks an in-flight action", () => {
    const linked = {
      ...episode,
      stillUrl: "/test.jpg",
    };
    const html = renderToStaticMarkup(
      <ContinueWatching
        episodes={[linked, episode]}
        pendingIds={["1"]}
        onWatch={() => undefined}
      />,
    );
    expect(html).toContain("Saving watched status");
    expect(html).toContain('src="/test.jpg"');
    expect(html).toContain("disabled");
  });
  it("shows the upcoming date and episode without a watched action", () => {
    const html = renderToStaticMarkup(<UpcomingRow episode={episode} />);
    expect(html).toContain("Fri 11 Dec");
    expect(html).not.toContain("button");
  });
  it("exposes an undo action and announces its episode", () => {
    const html = renderToStaticMarkup(
      <UndoToast message="Marked Severance watched" onUndo={() => undefined} />,
    );
    expect(html).toContain("Marked Severance watched");
    expect(html).toContain("Undo");
  });
});

it("leaves the empty queue for the route's empty state", () => {
  expect(renderToStaticMarkup(<ContinueWatching episodes={[]} onWatch={() => undefined} />)).toBe(
    "",
  );
});
it.each([
  ["/search", "Search"],
  ["/show/1", "Show"],
])("displays the secondary page title for %s", (path, title) => {
  const html = renderToStaticMarkup(
    <Shell path={path} date="2026-12-13">
      Content
    </Shell>,
  );
  expect(/<h1\b[^>]*>([^<]*)<\/h1>/.exec(html)?.[1]).toBe(title);
});

it("links a tracked show's title to its own page in both sections", () => {
  const linked = { ...episode, showHref: "/show/123" };
  expect(renderToStaticMarkup(<UpcomingRow episode={linked} />)).toContain('href="/show/123"');
  expect(
    renderToStaticMarkup(<ContinueWatching episodes={[linked]} onWatch={() => undefined} />),
  ).toContain('href="/show/123"');
});
