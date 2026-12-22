import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import "../../ui/tokens.css";
import { ResearchNotice } from "./ResearchNotice";
const { read, save } = vi.hoisted(() => ({
  read: vi.fn<() => Promise<number | null>>(),
  save: vi.fn(),
}));
vi.mock("./commands", () => ({ readShortcutReview: read, saveResearchChange: save }));
const notice = page.getByRole("region", { name: "Research options changed" });
const keep = page.getByRole("button", { name: "Keep current settings" });
const review = page.getByRole("button", { name: "Review changes" });
let cleanup: () => void;
function show() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  root.render(<ResearchNotice review={open} />);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return open;
}
afterEach(() => {
  cleanup();
  read.mockReset();
  save.mockReset();
});
it("does not interrupt readers with no new permission to review", async () => {
  read.mockResolvedValue(null);
  show();
  await expect.poll(() => read.mock.calls.length).toBe(1);
  expect(notice.query()).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
it("opens a review without enabling collection", async () => {
  read.mockResolvedValue(12);
  const open = show();
  await expect.element(notice).toBeVisible();
  await review.click();
  expect(open).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});
it("leaves permissions unchanged and keeps the decision available after a failed save", async () => {
  read.mockResolvedValue(37);
  save.mockRejectedValueOnce(Error("failed")).mockResolvedValueOnce({});
  show();
  await keep.click();
  await expect.element(notice.getByRole("alert")).toBeVisible();
  await keep.click();
  await expect.element(notice).not.toBeInTheDocument();
  expect(save).toHaveBeenLastCalledWith({
    action: "shortcuts",
    revision: 37,
    shortcutDiagnostics: false,
  });
});
it.each(["foreground", "stale save"])(
  "retires the prompt after a decision elsewhere on %s",
  async (trigger) => {
    read.mockResolvedValueOnce(54).mockResolvedValue(null);
    show();
    await expect.element(notice).toBeVisible();
    if (trigger === "foreground") document.dispatchEvent(new Event("visibilitychange"));
    else {
      save.mockRejectedValueOnce(Error("changed"));
      await keep.click();
    }
    await expect.element(notice, { timeout: 750 }).not.toBeInTheDocument();
  },
);
