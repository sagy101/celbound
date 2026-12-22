import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import "../settings/sheet.css";
import "../settings/settings.css";
import "./reports.css";
import { deferred } from "../../tests/deferred";
import { configuredInbox, sendReport } from "../../integrations/send-report";
import { feedbackPreview } from "./feedback";
import { ReportReview } from "./ReportReview";
import { ResearchSummary } from "./ResearchSummary";
import { previewContribution, downloadContribution } from "./contribution";
import { generation } from "./visit";

vi.mock("./contribution", () => ({
  previewContribution: vi.fn(),
  downloadContribution: vi.fn(),
}));

vi.mock("../../integrations/send-report", () => ({
  configuredInbox: vi.fn(),
  sendReport: vi.fn(),
}));

const recipient = "https://reports.invalid";
const feedback = feedbackPreview(
  { issue: "general", expected: "An episode", actual: "A search", comment: "" },
  null,
  false,
);
const summary = JSON.stringify(
  {
    version: 1,
    period: "first 60 days",
    distinctSeries: {
      eligibleViewsUnder14Days: null,
      eligibleViews14To29Days: null,
      eligibleViews30DaysOrMore: null,
      firstMarkWithin14Days: null,
      secondMarkWithin30Days: null,
      added: "10-24",
      dismissed: null,
      verifiedEpisodePage: null,
      verifiedSeriesPage: null,
      searchPage: null,
    },
  },
  null,
  2,
);
const verify = vi.fn<() => Promise<boolean>>();
const button = (name: string) => page.getByRole("button", { name, exact: true });
const start = button("Review private send");
const confirm = button("Send feedback");
const retry = button("Retry send");
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;

function show(json = feedback, name: "feedback" | "summary" = "feedback") {
  root.render(
    <div className="viewing-settings">
      <dialog open className="settings-sheet report-dialog">
        <div className="settings-page">
          <ReportReview
            name={name}
            json={json}
            verify={verify}
            close={() => {
              root.render(null);
            }}
            edit={() => {
              root.render(<p>Editing</p>);
            }}
          >
            <p>Confirm this report</p>
          </ReportReview>
        </div>
      </dialog>
    </div>,
  );
}

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(configuredInbox).mockReturnValue(recipient);
  verify.mockResolvedValue(true);
});

afterEach(() => {
  root.unmount();
  host.remove();
  vi.resetAllMocks();
});

it.each(["feedback", "summary"] as const)(
  "shows the recipient and exact %s before explicit approval",
  async (name) => {
    const json = name === "feedback" ? feedback : summary;
    vi.mocked(sendReport).mockResolvedValue(true);
    show(json, name);
    await expect.element(button("Download " + name)).toBeVisible();
    expect(button("Send " + name).query()).toBeNull();
    await start.click();
    expect(sendReport).not.toHaveBeenCalled();
    await expect.element(page.getByText(/reports\.invalid/)).toBeVisible();
    expect(host.textContent).toMatch(/IP address/);
    expect(host.textContent).toContain("site’s origin");
    expect(host.textContent).toContain("30 days");
    expect(host.textContent).toContain("inbox owner");
    expect(host.textContent).toContain("trust this host");
    expect(host.textContent).toContain("standard Celbound inbox");
    expect(host.textContent).toContain("logs or backups");
    expect(host.textContent).toContain("Clearing local research leaves delivered copies intact.");
    expect(page.getByRole("code").element().textContent).toBe(json);
    await button("Send " + name).click();
    await expect.element(page.getByRole("status")).toBeVisible();
    expect(sendReport).toHaveBeenCalledOnce();
    const call = vi.mocked(sendReport).mock.calls[0]?.[0];
    expect(call?.json).toBe(json);
    expect(call?.origin).toBe(recipient);
    expect(call?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(host.textContent).toContain(call?.id);
    expect(button("Send " + name).query()).toBeNull();
  },
);

it.each(["unconfigured", "wrong kind", "unexpected fields"] as const)(
  "only offers download for %s",
  async (mode) => {
    if (mode === "unconfigured") vi.mocked(configuredInbox).mockReturnValue(null);
    show(mode === "wrong kind" ? summary : mode === "unexpected fields" ? "{}" : feedback);
    await expect.element(button("Download feedback")).toBeVisible();
    expect(start.query()).toBeNull();
    expect(sendReport).not.toHaveBeenCalled();
  },
);

it("rechecks consent and keeps one receipt across a manual retry", async () => {
  vi.mocked(sendReport).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  show();
  await start.click();
  await confirm.click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(sendReport).toHaveBeenCalledOnce();
  expect(verify).toHaveBeenCalledTimes(2);
  await retry.click();
  await expect.element(page.getByRole("status")).toBeVisible();
  expect(verify).toHaveBeenCalledTimes(3);
  expect(sendReport).toHaveBeenCalledTimes(2);
  expect(vi.mocked(sendReport).mock.calls[0]?.[0].id).toBe(
    vi.mocked(sendReport).mock.calls[1]?.[0].id,
  );
});

it("refuses a retry after revocation", async () => {
  vi.mocked(sendReport).mockResolvedValue(false);
  show();
  await start.click();
  await confirm.click();
  verify.mockResolvedValue(false);
  await retry.click();
  await expect.element(page.getByText(/permission changed/)).toBeVisible();
  expect(page.getByRole("code").query()).toBeNull();
  expect(sendReport).toHaveBeenCalledOnce();
});

it.each(["Cancel", "Edit", "revocation"])("aborts an in-flight request on %s", async (action) => {
  const pending = deferred<boolean>();
  vi.mocked(sendReport).mockReturnValue(pending.promise);
  show();
  await start.click();
  await confirm.click();
  await expect.poll(() => vi.mocked(sendReport).mock.calls.length).toBe(1);
  const signal = vi.mocked(sendReport).mock.calls[0]?.[0].signal;
  expect(signal?.aborted).toBe(false);
  if (action === "revocation") {
    const other = new BroadcastChannel("celbound.discover");
    other.postMessage(null);
    other.close();
  } else await button(action).click();
  await expect.poll(() => signal?.aborted).toBe(true);
  pending.resolve(true);
  expect(page.getByRole("status").query()).toBeNull();
});

it("requires a new confirmation after editing the report", async () => {
  show();
  await start.click();
  await expect.element(confirm).toBeVisible();
  show(feedback.replace("A search", "A page"));
  await expect.element(start).toBeVisible();
  expect(confirm.query()).toBeNull();
  expect(sendReport).not.toHaveBeenCalled();
});

it("returns to local download by keyboard without sending", async () => {
  show();
  await start.click();
  await expect.element(page.getByRole("heading", { name: "Confirm private send" })).toHaveFocus();
  await userEvent.tab();
  await expect.element(confirm).toHaveFocus();
  await button("Back to review").click();
  await expect.element(button("Download feedback")).toBeVisible();
  expect(sendReport).not.toHaveBeenCalled();
});

it("requires a fresh review if the recipient changes", async () => {
  show();
  await start.click();
  await expect.element(confirm).toBeVisible();
  vi.mocked(configuredInbox).mockReturnValue("https://other.invalid");
  show();
  await expect.element(start).toBeVisible();
  expect(confirm.query()).toBeNull();
  expect(sendReport).not.toHaveBeenCalled();
});

it("prevents sending if consent changes while the final check is pending", async () => {
  const check = deferred<boolean>();
  verify.mockResolvedValueOnce(true).mockReturnValueOnce(check.promise);
  show();
  await start.click();
  await confirm.click();
  const other = new BroadcastChannel("celbound.discover");
  other.postMessage(null);
  other.close();
  await expect.element(page.getByText(/permission changed/)).toBeVisible();
  check.resolve(true);
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => {
      resolve();
    }),
  );
  expect(sendReport).not.toHaveBeenCalled();
});

async function revokeInAnotherTab() {
  const before = generation;
  const other = new BroadcastChannel("celbound.discover");
  other.postMessage(null);
  other.close();
  await expect.poll(() => generation).toBeGreaterThan(before);
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        resolve();
      }),
    ),
  );
}

function showResearchReport(name: "feedback" | "summary") {
  if (name === "feedback") {
    show();
    return;
  }
  vi.mocked(previewContribution).mockResolvedValue({ revision: 5, json: summary });
  vi.mocked(downloadContribution).mockResolvedValue(summary);
  root.render(<ResearchSummary close={vi.fn()} />);
}

it.each(["feedback", "summary"] as const)(
  "keeps a deletion reference after a lost %s response and revocation",
  async (name) => {
    vi.mocked(sendReport).mockResolvedValue(false);
    showResearchReport(name);
    await start.click();
    await button("Send " + name).click();
    await expect.element(retry).toBeVisible();
    const id = vi.mocked(sendReport).mock.calls[0]?.[0].id;
    if (!id) throw Error("Missing report reference");
    expect(page.getByText(id, { exact: true }).element()).toBeVisible();
    expect(host.textContent).toContain("Delivery is unconfirmed");
    await revokeInAnotherTab();
    expect(page.getByText(id, { exact: true }).element()).toBeVisible();
    expect(host.textContent).toContain("Delivery is unconfirmed");
    expect(host.textContent).not.toContain("Report received");
    expect(host.textContent).not.toContain(name === "summary" ? summary : feedback);
    expect(retry.query()).toBeNull();
    expect(button("Send " + name).query()).toBeNull();
    expect(sendReport).toHaveBeenCalledOnce();
  },
);

it.each(["feedback", "summary"] as const)(
  "keeps a confirmed %s receipt after revocation",
  async (name) => {
    vi.mocked(sendReport).mockResolvedValue(true);
    showResearchReport(name);
    await start.click();
    await button("Send " + name).click();
    await expect.element(page.getByRole("status")).toBeVisible();
    const id = vi.mocked(sendReport).mock.calls[0]?.[0].id;
    if (!id) throw Error("Missing report reference");
    await revokeInAnotherTab();
    expect(page.getByText(id, { exact: true }).element()).toBeVisible();
    expect(host.textContent).toContain("Report received");
    expect(host.textContent).not.toContain("Delivery is unconfirmed");
    expect(host.textContent).not.toContain(name === "summary" ? summary : feedback);
    expect(retry.query()).toBeNull();
  },
);
