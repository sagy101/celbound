import { useLayoutEffect, useRef, useState } from "react";
import type { Shortcut } from "../../lib/shortcut";
import { canAnimate } from "../../ui/effects/motion-policy";
import { Button } from "../../ui/primitives/button";
import { Icon } from "../../ui/primitives/icon";
import { ServiceMark } from "./ServiceMark";
import { ShortcutInsert } from "./ShortcutInsert";
import "./shortcut-editor.css";

interface EditorProps {
  value: Shortcut[];
  onChange: (value: Shortcut[]) => void;
  disabled: boolean;
  onEditing?: (editing: boolean) => void;
}

export function ShortcutEditor({ value, onChange, disabled, onEditing }: EditorProps) {
  const [draft, setDraft] = useState<Shortcut | "new" | null>(null);
  const [removed, setRemoved] = useState<{ service: Shortcut; index: number } | null>(null);
  const [result, setResult] = useState("");
  const list = useRef<HTMLFieldSetElement>(null);
  const focus = useRef<string | null>(null);
  const positions = useRef(new Map<Element, number>());
  useLayoutEffect(() => {
    onEditing?.(!!draft);
  }, [draft, onEditing]);
  useLayoutEffect(() => {
    if (focus.current) {
      list.current
        ?.querySelector<HTMLButtonElement>('[data-focus="' + focus.current + '"]')
        ?.focus();
      focus.current = null;
    }
    for (const [row, top] of positions.current) {
      const y = top - row.getBoundingClientRect().top;
      if (y && row.isConnected && canAnimate())
        row.animate([{ transform: "translateY(" + String(y) + "px)" }, { transform: "none" }], {
          duration: 190,
          easing: "cubic-bezier(.2,.8,.2,1)",
        });
    }
    positions.current.clear();
  });

  function place(service: Shortcut, index: number, verb: string) {
    const next = value.slice();
    next.splice(index, 0, service);
    setRemoved(null);
    setDraft(null);
    focus.current = service.id;
    setResult(service.name + " " + verb + ". Choose Save changes to keep it.");
    onChange(next);
  }
  function move(index: number, step: number) {
    const to = index + step;
    if (to < 0 || to >= value.length) return;
    for (const row of list.current?.querySelectorAll(".shortcut-editor-row") ?? [])
      positions.current.set(row, row.getBoundingClientRect().top);
    const next = value.slice();
    const [service] = next.splice(index, 1);
    if (!service) return;
    next.splice(to, 0, service);
    onChange(next);
    setResult(service.name + " moved to position " + String(to + 1) + ".");
  }
  function open(service: Shortcut | "new") {
    setDraft(service);
    setResult("");
  }
  return (
    <fieldset ref={list} className="shortcut-editor" disabled={disabled}>
      <legend>My shortcuts</legend>
      {draft ? (
        <ShortcutInsert
          value={value}
          initial={draft === "new" ? null : draft}
          onApply={(service) => {
            if (draft === "new") {
              place(service, value.length, "added");
              return;
            }
            setRemoved(null);
            onChange(value.map((item) => (item.id === service.id ? service : item)));
            focus.current = service.id;
            setDraft(null);
            setResult(service.name + " ready. Choose Save changes to keep it.");
          }}
          onCancel={() => {
            focus.current = draft === "new" ? "add" : draft.id;
            setDraft(null);
          }}
          onRemove={
            draft === "new"
              ? undefined
              : () => {
                  setRemoved({
                    service: draft,
                    index: value.findIndex((item) => item.id === draft.id),
                  });
                  onChange(value.filter((item) => item.id !== draft.id));
                  focus.current = "undo";
                  setDraft(null);
                }
          }
        />
      ) : (
        <>
          {value.length === 0 && !removed && <p>Keep personal links in Where to watch.</p>}
          {value.map((item, index) => (
            <div key={item.id} className="shortcut-editor-row">
              <button
                type="button"
                data-focus={item.id}
                aria-label={"Edit " + item.name}
                onClick={() => {
                  open(item);
                }}
              >
                <ServiceMark service={item} />
                <span className="shortcut-editor-name">
                  {item.name}
                  <small>{new URL(item.origin).hostname}</small>
                </span>
                <Icon name="next" />
              </button>
              {value.length > 1 && (
                <div>
                  {([-1, 1] as const).map((step) => (
                    <button
                      key={step}
                      type="button"
                      aria-disabled={!value[index + step]}
                      aria-label={"Move " + item.name + (step < 0 ? " up" : " down")}
                      onClick={() => {
                        move(index, step);
                      }}
                    >
                      <Icon name={step < 0 ? "previous" : "next"} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {removed && (
            <div className="shortcut-editor-undo">
              <span role="status">{removed.service.name} removed</span>
              <Button
                type="button"
                data-focus="undo"
                onClick={() => {
                  place(removed.service, removed.index, "restored");
                }}
              >
                Undo
              </Button>
            </div>
          )}
          {value.length < 12 ? (
            <Button
              type="button"
              data-focus="add"
              onClick={() => {
                open("new");
              }}
            >
              <Icon name="add" />
              Add service
            </Button>
          ) : (
            <p>All 12 shortcuts in use.</p>
          )}
          {result && (
            <small key={result} role="status">
              {result}
            </small>
          )}
        </>
      )}
    </fieldset>
  );
}
