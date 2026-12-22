import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import "../settings/sheet.css";
import "../settings/settings.css";
import { deferred } from "../../tests/deferred";
import { generation } from "./visit";
import { ReportSettings } from "./ReportSettings";
import { listFeedbackIncidents, verifyFeedbackIncident } from "./feedback-commands";
import { downloadContribution, previewContribution } from "./contribution";
import type { FeedbackIncident } from "./feedback";

vi.mock("./feedback-commands", () => ({
  listFeedbackIncidents: vi.fn(),
  verifyFeedbackIncident: vi.fn(),
}));
vi.mock("./contribution", () => ({
  downloadContribution: vi.fn(),
  previewContribution: vi.fn(),
}));

const button = (name: string) => page.getByRole("button", { name, exact: true });
const open = button("Prepare feedback");
const summary = button("Preview research summary");
const preview = button("Preview feedback");
const download = button("Download feedback");
const issue = page.getByRole("combobox", { name: "Issue type" });
const expected = page.getByRole("textbox", { name: "Expected result" });
const actual = page.getByRole("textbox", { name: "Actual result" });
const include = page.getByRole("checkbox", { name: "Include diagnostics" });
const incident: FeedbackIncident = {
  token: "a".repeat(64),
  label: "2026-11-01 07:01:59 UTC · Undo removed watch marks",
  diagnostics: { kind: "progress", operation: "undo", marks: "removed" },
};
let cleanup: () => void;
function show() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(<ReportSettings />);
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  return vi.spyOn(URL, "createObjectURL");
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function describeIssue() {
  await open.click();
  await expected.fill("Undo once");
  await actual.fill("No visible change");
}

it("keeps text private, previews edits and downloads only the reviewed JSON", async () => {
  const blobs = show();
  await describeIssue();
  await actual.fill("Email me at sample@example.org");
  await expect.element(page.getByText(/remove.*personal/i)).toBeVisible();
  await preview.click();
  await button("Edit").click();
  await actual.fill("No visible change");
  expect(download.query()).toBeNull();
  await preview.click();
  const disclosure = page.getByText("Show exact data");
  await disclosure.click();
  const json = page.getByRole("code").element().textContent;
  expect(json).toContain("No visible change");
  expect(json).not.toContain("example.org");
  expect(listFeedbackIncidents).not.toHaveBeenCalled();
  expect(verifyFeedbackIncident).not.toHaveBeenCalled();
  expect(blobs).not.toHaveBeenCalled();
  await download.click();
  await expect.element(open).toHaveFocus();
  expect(blobs).toHaveBeenCalledOnce();
  const file = blobs.mock.calls[0]?.[0];
  if (!(file instanceof Blob)) throw Error("Missing local file");
  expect(await file.text()).toBe(json);
});

it("opens GitHub without prefill and discards the draft with Escape", async () => {
  const blobs = show();
  await describeIssue();
  const link = page.getByRole("link", { name: /public GitHub issue/i });
  expect(link.element().getAttribute("href")).toBe(
    "https://github.com/sagy101/celbound/issues/new",
  );
  expect(link.element().getAttribute("rel")).toContain("noreferrer");
  await preview.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(open).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(actual).toHaveValue("");
  expect(blobs).not.toHaveBeenCalled();
});

it.each(["shortcut", "listing", "recommendation", "progress"])(
  "offers text alone when %s has no eligible incident",
  async (value) => {
    vi.mocked(listFeedbackIncidents).mockResolvedValue([]);
    show();
    await describeIssue();
    await issue.selectOptions(value);
    await expect.element(page.getByText(/no matching/i)).toBeVisible();
    expect(include.query()).toBeNull();
    await preview.click();
    await expect.element(download).toBeVisible();
    expect(verifyFeedbackIncident).not.toHaveBeenCalled();
  },
);

async function chooseIncident() {
  vi.mocked(listFeedbackIncidents).mockResolvedValue([
    { ...incident, token: "b".repeat(64), label: "Earlier" },
    incident,
  ]);
  await describeIssue();
  await issue.selectOptions("progress");
  await expect.element(include).not.toBeChecked();
  await include.click();
  await expect.element(preview).toBeDisabled();
  await page.getByRole("radio", { name: incident.label }).click();
  await preview.click();
}

it("rechecks the chosen incident and refuses a revoked grant", async () => {
  const blobs = show();
  vi.mocked(verifyFeedbackIncident).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await chooseIncident();
  await page.getByText("Show exact data").click();
  const json = page.getByRole("code").element().textContent;
  expect(json).toContain("removed");
  expect(json).not.toContain(incident.token);
  expect(json).not.toContain("2026-11");
  await download.click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Research data or permission changed. Start a new preview.");
  expect(verifyFeedbackIncident).toHaveBeenCalledTimes(2);
  expect(verifyFeedbackIncident).toHaveBeenLastCalledWith({
    data: { issue: "progress", incident },
  });
  expect(download.query()).toBeNull();
  expect(blobs).not.toHaveBeenCalled();
});

it("cannot download after canceling a pending recheck", async () => {
  const check = deferred<boolean>();
  const blobs = show();
  vi.mocked(verifyFeedbackIncident).mockResolvedValueOnce(true).mockReturnValueOnce(check.promise);
  await chooseIncident();
  await download.click();
  await button("Cancel").click();
  check.resolve(true);
  await expect.element(open).toHaveFocus();
  expect(blobs).not.toHaveBeenCalled();
});

it("discards a pending summary when another tab changes consent", async () => {
  const pending = deferred<Awaited<ReturnType<typeof previewContribution>>>();
  vi.mocked(previewContribution)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce("inactive");
  show();
  await summary.click();
  await expect.poll(() => vi.mocked(previewContribution).mock.calls.length).toBe(1);
  const before = generation;
  const other = new BroadcastChannel("celbound.discover");
  other.postMessage(null);
  other.close();
  await expect.poll(() => generation).toBeGreaterThan(before);
  pending.resolve({ revision: 5, json: '{"sample":"10-24"}' });
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        resolve();
      }),
    );
  });
  expect(page.getByRole("code").query()).toBeNull();
  expect(button("Download summary").query()).toBeNull();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Research data or permission changed. Start a new preview.");
  await button("Cancel").click();
  await summary.click();
  await expect.element(page.getByText(/research is off/i)).toBeVisible();
});

it("does not export a changed research summary", async () => {
  const blobs = show();
  vi.mocked(previewContribution).mockResolvedValue({ revision: 5, json: '{"sample":"10-24"}' });
  vi.mocked(downloadContribution).mockResolvedValue(null);
  await summary.click();
  await expect.element(page.getByRole("code")).toHaveTextContent('{"sample":"10-24"}');
  expect(downloadContribution).not.toHaveBeenCalled();
  await button("Download summary").click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Research data or permission changed. Start a new preview.");
  expect(blobs).not.toHaveBeenCalled();
});

it("blocks likely credentials until removed", async () => {
  show();
  await describeIssue();
  await actual.fill("password=fictional");
  await expect.element(preview).toBeDisabled();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await actual.fill("A typo");
  await expect.element(preview).toBeEnabled();
});

it("allows text only after lookup failure", async () => {
  vi.mocked(listFeedbackIncidents).mockRejectedValue(Error("offline"));
  show();
  await describeIssue();
  await issue.selectOptions("listing");
  await expect.element(page.getByText(/couldn’t check research/i)).toBeVisible();
  await preview.click();
  await expect.element(download).toBeVisible();
  expect(verifyFeedbackIncident).not.toHaveBeenCalled();
});

it("drops invalid diagnostics before preview and keeps the user's text", async () => {
  vi.mocked(verifyFeedbackIncident).mockResolvedValue(false);
  show();
  await chooseIncident();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await expect.element(actual).toHaveValue("No visible change");
  expect(download.query()).toBeNull();
  expect(include.query()).toBeNull();
  await preview.click();
  await page.getByText("Show exact data").click();
  expect(page.getByRole("code").element().textContent).not.toContain("diagnostics");
});

it("allows a retry after verification fails without enabling duplicate download", async () => {
  const blobs = show();
  vi.mocked(verifyFeedbackIncident)
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(true);
  await chooseIncident();
  await download.click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(blobs).not.toHaveBeenCalled();
  await download.click();
  await expect.element(open).toHaveFocus();
  expect(blobs).toHaveBeenCalledOnce();
});

it.each(["inactive", "too-few", "early", "incomplete"] as const)(
  "declines an %s summary",
  async (reason) => {
    vi.mocked(previewContribution).mockResolvedValue(reason);
    show();
    await summary.click();
    await expect.element(page.getByRole("status")).toBeVisible();
    expect(button("Download summary").query()).toBeNull();
  },
);

it("downloads only the reviewed summary after rechecking", async () => {
  const blobs = show();
  const json = '{"sample":"10-24"}';
  vi.mocked(previewContribution).mockResolvedValue({ revision: 9, json });
  vi.mocked(downloadContribution).mockResolvedValue(json);
  await summary.click();
  await expect.element(page.getByRole("code")).toHaveTextContent(json);
  await button("Download summary").click();
  await expect.element(summary).toHaveFocus();
  expect(blobs).toHaveBeenCalledOnce();
  const file = blobs.mock.calls[0]?.[0];
  if (!(file instanceof Blob)) throw Error("Missing local file");
  expect(await file.text()).toBe(json);
});

it("opens the exact data with a keyboard and fits doubled text", async () => {
  const before = document.documentElement.style.fontSize;
  show();
  try {
    document.documentElement.style.fontSize = "200%";
    await describeIssue();
    await preview.click();
    const dialog = page.getByRole("dialog", { name: "Feedback" });
    const heading = page.getByRole("heading", { name: "Review feedback" });
    await expect.element(heading).toHaveFocus();
    await userEvent.tab();
    await expect.element(page.getByText("Show exact data")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("code")).toBeVisible();
    expect(dialog.element().scrollWidth).toBeLessThanOrEqual(dialog.element().clientWidth);
    await userEvent.tab();
    await expect.element(download).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(open).toHaveFocus();
  } finally {
    document.documentElement.style.fontSize = before;
  }
});
