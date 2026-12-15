import type { Meta, StoryObj } from "@storybook/react-vite";
import { Shell } from "../../src/ui/shell";
const meta = {
  title: "Navigation/Shell",
  component: Shell,
  parameters: { layout: "fullscreen" },
  args: { path: "/", date: "2026-06-12", children: null },
} satisfies Meta<typeof Shell>;
export default meta;
type Story = StoryObj<typeof meta>;
export const UpNext: Story = {};
export const Library: Story = { args: { path: "/library" } };
export const Calendar: Story = { args: { path: "/calendar" } };
export const Discover: Story = { args: { path: "/discover" } };
