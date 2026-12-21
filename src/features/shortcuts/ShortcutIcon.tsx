import { useRef, useState } from "react";
import { Button } from "../../ui/primitives/button";
import { ServiceMark } from "./ServiceMark";
import type { Shortcut } from "../../lib/shortcut";

async function localIcon(file: File) {
  if (file.size > 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    return;
  const image = await createImageBitmap(file, { resizeWidth: 48, resizeHeight: 48 });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 48;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  } finally {
    image.close();
  }
}

export function ShortcutIcon({
  service,
  onChange,
  busy,
  onBusy,
}: {
  busy: boolean;
  onBusy: (busy: boolean) => void;
  service: Shortcut;
  onChange: (icon?: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(false);

  async function select(image: File) {
    onBusy(true);
    setError(false);
    try {
      const icon = await localIcon(image);
      if (icon) onChange(icon);
      else setError(true);
    } catch {
      setError(true);
    } finally {
      onBusy(false);
    }
  }
  return (
    <div className="shortcut-editor-icon">
      <ServiceMark service={service} />
      <input
        hidden
        type="file"
        ref={file}
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const image = e.target.files?.[0];
          e.target.value = "";
          if (image) void select(image);
        }}
      />
      <Button
        type="button"
        disabled={busy}
        onClick={() => {
          file.current?.click();
        }}
      >
        {busy ? "Printing…" : "Change icon"}
      </Button>
      {service.icon && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            onChange();
            setError(false);
          }}
        >
          Use letter
        </Button>
      )}
      {error && <p role="alert">Choose a PNG, JPEG or WebP under 1 MB.</p>}
    </div>
  );
}
