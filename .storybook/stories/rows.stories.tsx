import type { Meta, StoryObj } from "@storybook/react-vite";
import { UpcomingRow } from "../../src/ui/episodes";
import { current, longTitle } from "./fixture";
const meta = {
  title: "Tracking/Upcoming row",
  component: UpcomingRow,
  args: { episode: current },
} satisfies Meta<typeof UpcomingRow>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Dated: Story = {};
export const UnknownDate: Story = {
  args: { episode: { ...current, airDate: null, stillUrl: null } },
};
export const LongTitle: Story = {
  args: {
    episode: {
      ...current,
      show: longTitle,
      title: longTitle,
      showHref: "#show",
      episode: 102,
      stock: "cyan",
    },
  },
};
export const Empty: Story = {
  name: "Empty artwork",
  args: { episode: { ...current, stillUrl: null } },
};
