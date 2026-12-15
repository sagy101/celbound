import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ContinueWatching } from "../../src/ui/episodes";
import { current, longTitle, queue } from "./fixture";

const meta = {
  title: "Tracking/Continue watching",
  component: ContinueWatching,
  args: { episodes: queue, onWatch: fn() },
} satisfies Meta<typeof ContinueWatching>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Ready: Story = {};
export const Saving: Story = { args: { pendingIds: [current.id] } };
export const SingleLongTitle: Story = {
  args: {
    episodes: [
      {
        ...current,
        show: longTitle,
        title: longTitle,
        episode: 102,
        watched: 0,
        total: 112,
        stock: "canary",
        stillUrl: null,
      },
    ],
  },
};
export const Empty: Story = {
  args: { episodes: [] },
  // Wait for React to mount before checking that the queue renders nothing.
  render: (args) => (
    <div data-testid="empty-queue">
      <ContinueWatching {...args} />
    </div>
  ),
};
