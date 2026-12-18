import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";
import { CinemaContext, type CinemaAccess } from "../cinema/context";
import { DiscoverPage } from "../discover/DiscoverPage";
import type { OnView } from "../discover/measurement/observe";
import { Story } from "../preview/Story";
import { mount } from "../show/components/catalog-fixture";
import { ShowTrailer } from "../show/components/ShowTrailer";
import "../../ui/tokens.css";

const url = "https://www.youtube.com/watch?v=DemoVideo00";
const link = page.getByRole("link", { name: "Watch on YouTube" });
const original = location.href;
const cinema: CinemaAccess = {
  status: "connected",
  episode: () => null,
  open: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  save: vi.fn(),
  override: vi.fn(),
  preferences: { audio: "ja", subtitles: "en" },
};
let cleanup: () => void;
beforeEach(async () => {
  await cdp().send("Fetch.enable", {
    patterns: [{ urlPattern: "https://www.youtube-nocookie.com/embed/*" }],
  });
});
afterEach(async () => {
  cleanup();
  history.replaceState(null, "", original);
  await cdp().send("Fetch.disable");
  vi.restoreAllMocks();
});
async function externalOnly() {
  await expect.element(link).toHaveAttribute("href", url);
  expect(link.element().getAttribute("rel")).toBe("noreferrer");
  expect(link.element().getAttribute("target")).toBe("_blank");
  expect(page.getByRole("button", { name: /^(Play|Close|Retry) trailer$/ }).all()).toHaveLength(0);
  expect(document.querySelector("iframe")).toBeNull();
}

it("offers the verified show trailer only as an external link while connected", async () => {
  cleanup = mount(
    <CinemaContext value={cinema}>
      <ShowTrailer title="Fiction" id={6} read={() => Promise.resolve(url)} />
    </CinemaContext>,
  );
  await page.getByRole("button", { name: "Series trailer for Fiction" }).click();
  await externalOnly();
});

it("consumes a connected preview start without navigating or reporting a play", async () => {
  const onStart = vi.fn();
  const onTrailer = vi.fn();
  const navigate = vi.spyOn(window, "open").mockReturnValue(null);
  cleanup = mount(
    <CinemaContext value={cinema}>
      <Story
        id={6}
        poster={null}
        title="Fiction"
        trailer={url}
        playTrailer
        onScreeningStart={onStart}
        onTrailer={onTrailer}
        close={vi.fn()}
      >
        {null}
      </Story>
    </CinemaContext>,
  );
  await externalOnly();
  expect(onStart).toHaveBeenCalledTimes(1);
  expect(navigate).not.toHaveBeenCalled();
  expect(location.href).toBe(original);
  expect(onTrailer).not.toHaveBeenCalled();
});

function ConnectingStory() {
  const [status, setStatus] = useState<CinemaAccess["status"]>("setup");
  return (
    <CinemaContext value={{ ...cinema, status }}>
      <Story id={6} poster={null} title="Fiction" trailer={url} close={vi.fn()}>
        <button
          type="button"
          onClick={() => {
            setStatus("connected");
          }}
        >
          Connect
        </button>
      </Story>
    </CinemaContext>
  );
}

it("keeps inline playback in setup and removes a running frame on connection", async () => {
  cleanup = mount(<ConnectingStory />);
  await expect.element(page.getByRole("button", { name: "Play trailer" })).toBeVisible();
  await page.getByRole("button", { name: "Play trailer" }).click();
  await expect.poll(() => document.querySelector("iframe")).not.toBeNull();
  await page.getByRole("button", { name: "Connect" }).click();
  await externalOnly();
});

it("rejects untrusted trailer destinations even on connected previews", () => {
  cleanup = mount(
    <CinemaContext value={cinema}>
      <Story
        id={6}
        poster={null}
        title="Fiction"
        trailer={url + "&extra=1"}
        playTrailer
        close={vi.fn()}
      >
        {null}
      </Story>
    </CinemaContext>,
  );
  expect(link.all()).toHaveLength(0);
  expect(document.querySelector("iframe")).toBeNull();
});

it.each([true, false])(
  "reports only a preview and an explicit external choice in Discover with consent %s",
  async (consent) => {
    const onView = vi.fn<OnView>();
    const card = {
      id: 6,
      tmdbId: 106,
      title: "Fiction",
      banner: null,
      poster: null,
      trailer: url,
      premiere: null,
      score: 80,
      genres: [],
      services: [],
      why: "Mystery",
      inLibrary: false,
      wildcard: false,
    };
    cleanup = mount(
      <CinemaContext value={cinema}>
        <DiscoverPage
          data={{
            season: "Fall",
            researchInteractions: consent,
            nextSeason: "Winter",
            picks: [],
            sequels: [card],
            upcoming: [],
          }}
          onView={onView}
          add={vi.fn()}
          dismiss={vi.fn()}
        />
      </CinemaContext>,
    );
    await page.getByRole("button", { name: "Trailer · Fiction" }).click();
    await externalOnly();
    const events = () => onView.mock.calls.map(([view]) => view.kind);
    expect(events()).toEqual(consent ? ["action", "preview"] : ["action"]);
    document.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
      },
      { once: true },
    );
    link.element().focus();
    await userEvent.keyboard("{Enter}");
    expect(events()).toEqual(consent ? ["action", "preview", "trailer-external"] : ["action"]);
  },
);
