import { Icon } from "./icon";
import { Slot } from "@radix-ui/react-slot";
import { useState, type ComponentProps } from "react";
type ButtonProps = ComponentProps<"button"> & { asChild?: boolean };
export function Button({ asChild = false, className = "", ...props }: ButtonProps) {
  const Element = asChild ? Slot : "button";
  return <Element className={`paper-button ${className}`} {...props} />;
}

export function CloseButton({
  label = "Close",
  ...props
}: Pick<ComponentProps<"button">, "onClick" | "ref"> & { label?: "Close" | "Dismiss" }) {
  return (
    <button type="button" className="paper-button compact-close" aria-label={label} {...props}>
      <Icon name="close" />
    </button>
  );
}

export function ReloadButton({
  children = "Reload",
  disabled,
  ...props
}: Pick<ComponentProps<"button">, "aria-label" | "children" | "className" | "disabled" | "ref">) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...props}
      type="button"
      disabled={busy || disabled}
      aria-busy={busy}
      onClick={() => {
        setBusy(true);
        window.location.reload();
      }}
    >
      {busy ? "Reloading…" : children}
    </Button>
  );
}
