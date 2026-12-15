import { CloseButton } from "../../../ui/primitives/button";
import { useRef, useState } from "react";
import { ignoreHeldEnter, useShowDialog } from "./use-show-dialog";
import "./art-print.css";

interface Art {
  src: string;
  title: string;
}

export function ArtPrint({ src, title }: Art) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="art-open"
        aria-label={"View artwork for " + title}
        aria-haspopup="dialog"
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          setOpen(true);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="24"
          height="24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M5 11V5h6m8 8v6h-6M5 5l5 5m9 9-5-5" />
        </svg>
      </button>
      {open && (
        <PrintSheet
          src={src}
          title={title}
          close={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

const inks = ["Colour", "Pulp", "Screen"] as const;

function PrintSheet({ src, title, close }: Art & { close: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialog = useShowDialog();
  const [ink, setInk] = useState<(typeof inks)[number]>("Colour");
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  return (
    <dialog
      className="print-sheet"
      ref={dialog}
      onKeyDown={ignoreHeldEnter}
      aria-label={title + " artwork"}
      onCancel={close}
    >
      <header>
        <strong>{title}</strong>
        <CloseButton ref={closeButton} onClick={close} />
      </header>
      <figure data-print={ink}>
        <img
          key={attempt}
          src={src}
          alt={title + " poster"}
          hidden={status !== "ready"}
          onLoad={() => {
            setStatus("ready");
          }}
          onError={() => {
            setStatus("failed");
          }}
        />
        {status === "loading" && <span role="status">Opening artwork…</span>}
        {status === "failed" && (
          <div role="alert">
            Artwork unavailable.
            <button
              type="button"
              onClick={() => {
                closeButton.current?.focus({ preventScroll: true });
                setAttempt(attempt + 1);
                setStatus("loading");
              }}
            >
              Retry artwork
            </button>
          </div>
        )}
      </figure>
      <div className="print-inks" role="radiogroup" aria-label="Print style">
        {inks.map((name) => (
          <label key={name}>
            <input
              type="radio"
              name="ink"
              value={name}
              checked={ink === name}
              onChange={() => {
                setInk(name);
              }}
            />
            {name}
          </label>
        ))}
      </div>
      <small>Poster from TMDB</small>
    </dialog>
  );
}
