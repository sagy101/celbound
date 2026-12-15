import { useState, type ReactNode } from "react";

interface Props {
  src: string;
  onReady?: (image: HTMLImageElement) => void;
  children?: ReactNode;
  printable?: boolean;
  loading?: "eager" | "lazy";
}

// Changing episode or poster starts a new attempt, even after a CDN failure.
export function CatalogImage(props: Props) {
  return <ImageAttempt key={props.src} {...props} />;
}

function ImageAttempt({ src, onReady, children, printable = false, loading = "lazy" }: Props) {
  const [mode, setMode] = useState(printable ? "texture" : "display");
  if (mode === "missing") return children;
  function failed() {
    // A server may allow display without allowing a WebGL texture.
    setMode(mode === "texture" ? "display" : "missing");
  }
  return (
    <img
      key={mode}
      ref={(image) => {
        // SSR images may have failed before React attached the error handler.
        if (!image?.complete) return;
        if (image.naturalWidth) onReady?.(image);
        else failed();
      }}
      crossOrigin={mode === "texture" ? "anonymous" : undefined}
      src={src}
      alt=""
      loading={loading}
      onLoad={(event) => onReady?.(event.currentTarget)}
      onError={failed}
    />
  );
}
