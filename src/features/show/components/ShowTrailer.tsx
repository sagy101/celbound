import { useEffect, useRef, useState } from "react";
import { CloseButton } from "../../../ui/primitives/button";
import { Icon } from "../../../ui/primitives/icon";
import { useDialogPress } from "../../../ui/use-dialog-press";
import { Trailer } from "../../screening/Trailer";
import { ignoreHeldEnter, useShowDialog } from "./use-show-dialog";
import "./show-trailer.css";

export type ReadTrailer = (id: number) => Promise<string | null>;
interface Source {
  id: number;
  title: string;
  read: ReadTrailer;
}

export function ShowTrailer(props: Source) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="show-trailer-open"
        title="Series trailer"
        aria-haspopup="dialog"
        aria-label={"Series trailer for " + props.title}
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="trailer" />
        <span>Trailer</span>
      </button>
      {open && (
        <TrailerSheet
          {...props}
          close={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function TrailerSheet({ id, title, read, close }: Source & { close: () => void }) {
  const dialog = useShowDialog();
  const button = useRef<HTMLButtonElement>(null);
  const press = useDialogPress();
  const [clip, setClip] = useState<string | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let active = true;
    void read(id).then(
      (url) => {
        if (active) setClip(url);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [id, read, failed]);

  return (
    <dialog
      className="story show-trailer"
      aria-label={title + " series trailer"}
      ref={dialog}
      onCancel={close}
      {...press}
      onKeyDown={ignoreHeldEnter}
    >
      <div className="story-leaf">
        <div className="story-header">
          <small>Series trailer · TMDB</small>
          <CloseButton ref={button} onClick={close} />
        </div>
        <h2>{title}</h2>
        {failed ? (
          <div role="alert">
            Couldn’t check for a trailer.{" "}
            <button
              type="button"
              onClick={() => {
                button.current?.focus();
                setFailed(false);
              }}
            >
              Retry
            </button>
          </div>
        ) : clip === undefined ? (
          <p role="status">Looking for a trailer…</p>
        ) : clip === null ? (
          <p role="status">No official series trailer found.</p>
        ) : (
          <Trailer url={clip} title={title} start={false} onStart={undefined} />
        )}
      </div>
    </dialog>
  );
}
