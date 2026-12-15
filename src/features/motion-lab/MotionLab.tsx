import { useEffect, useState } from "react";
import { ContinueWatching, UndoToast, type ReadyEpisode } from "../../ui/episodes";
import { ScreentoneBloom } from "../../ui/effects/screentone-bloom";
import { KeyVisualCard } from "../../ui/effects/key-visual-card";
import earthrise from "./art/earthrise.jpg";
import marble from "./art/blue-marble.jpg";
import "./lab.css";
const pages = [
  [
    { title: "Earthrise", src: earthrise },
    { title: "Above the lunar horizon", src: marble },
  ],
  [
    { title: "The Blue Marble", src: marble },
    { title: "The homeward journey", src: earthrise },
  ],
];
function printEpisodes(watched: readonly number[]) {
  return watched.flatMap((n, i) => {
    const episode = pages[i]?.[n];
    if (!episode) return [];
    const card: ReadyEpisode = {
      id: String(i),
      show: i === 0 ? "Apollo 8" : "Apollo 17",
      title: episode.title,
      season: 1,
      episode: n + 1,
      stock: i === 0 ? "cyan" : "canary",
      stillUrl: episode.src,
      airDate: null,
      watched: n,
      total: 2,
      ready: 2 - n,
    };
    return [card];
  });
}
export function MotionLab() {
  const [tab, setTab] = useState<"watch" | "cover">("watch"),
    [watched, setWatched] = useState([0, 0]);
  const [variant, setVariant] = useState("round");
  const [undo, setUndo] = useState<{ before: number[]; show: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => {
      setUndo(null);
    }, 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [undo]);
  return (
    <section className="motion-lab" data-variant={variant}>
      <header>
        <h2>Interaction lab</h2>
        <div role="group" aria-label="Motion study">
          <button
            aria-pressed={tab === "watch"}
            onClick={() => {
              setTab("watch");
            }}
          >
            Watch &amp; undo
          </button>
          <button
            aria-pressed={tab === "cover"}
            onClick={() => {
              setTab("cover");
            }}
          >
            Key visual
          </button>
        </div>
      </header>
      {tab === "watch" ? (
        <>
          <ScreentoneBloom>
            <ContinueWatching
              episodes={printEpisodes(watched)}
              onWatch={(id) => {
                const slot = Number(id);
                setUndo({ before: watched, show: slot === 0 ? "Apollo 8" : "Apollo 17" });
                setWatched(watched.map((n, i) => (i === slot ? n + 1 : n)));
              }}
            />
          </ScreentoneBloom>
          {watched.every((n) => n >= 2) && (
            <p className="lab-empty">
              All four episodes watched.{" "}
              <button
                onClick={() => {
                  setWatched([0, 0]);
                  setUndo(null);
                }}
              >
                Reset study
              </button>
            </p>
          )}
          <p className="lab-caption">
            Mark an episode to print its still in tone. Undo is available for five seconds.
          </p>
          <label className="lab-variant">
            Print variant{" "}
            <select
              value={variant}
              onChange={(e) => {
                setVariant(e.target.value);
              }}
            >
              <option value="round">Round stamp</option>
              <option value="proof">Square proof</option>
            </select>
          </label>
        </>
      ) : (
        <div className="lab-cover" data-stock="cyan">
          <KeyVisualCard
            src={marble}
            alt="Earth photographed by the Apollo 17 crew"
            label="Tilt the Blue Marble cover"
          />
          <div>
            <h3>The Blue Marble</h3>
            <p>
              Drag to tilt, then flick to release. Use the arrow keys to turn the cover or press
              Enter to flick.
            </p>
          </div>
        </div>
      )}
      {undo && (
        <UndoToast
          message={undo.show + " marked watched"}
          onUndo={() => {
            setWatched(undo.before);
            setUndo(null);
          }}
        />
      )}
    </section>
  );
}
