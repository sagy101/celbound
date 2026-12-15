import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../../src/ui/primitives/button";
import { Icon } from "../../src/ui/primitives/icon";

const meta = { title: "Primitives/Controls" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const ButtonStates: Story = {
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-4)" }}>
      <Button>Undo</Button>
      <Button disabled>Saving…</Button>
      <Button asChild>
        <a href="#library">Browse Library</a>
      </Button>
    </div>
  ),
};
export const Icons: Story = {
  render: () => (
    <ul
      aria-label="Navigation and action icons"
      style={{
        display: "flex",
        gap: "var(--space-6)",
        flexWrap: "wrap",
        listStyle: "none",
        padding: 0,
      }}
    >
      {(
        [
          "upNext",
          "library",
          "discover",
          "calendar",
          "search",
          "check",
          "previous",
          "next",
        ] as const
      ).map((name) => (
        <li key={name} style={{ display: "grid", justifyItems: "center", gap: "var(--space-2)" }}>
          <Icon name={name} />
          <span>{name}</span>
        </li>
      ))}
    </ul>
  ),
};
