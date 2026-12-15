import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { UndoToast } from "../../src/ui/episodes";
import { longTitle } from "./fixture";
const meta = {
  title: "Feedback/Undo",
  component: UndoToast,
  args: { message: "Night train marked watched", onUndo: fn() },
} satisfies Meta<typeof UndoToast>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Available: Story = {};
export const LongMessage: Story = { args: { message: longTitle + " marked watched" } };
