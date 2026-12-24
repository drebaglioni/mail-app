import { test, expect, Page, ElectronApplication } from "@playwright/test";
import { closeApp, launchElectronApp, waitForEmailListReady } from "./launch-helpers";

type TestStore = {
  getState: () => {
    emails: Array<{ id: string; threadId: string; accountId?: string }>;
    snoozedThreads: Map<string, { accountId: string }>;
  };
  setState: (state: Record<string, unknown>) => void;
};

declare const window: { __ZUSTAND_STORE__: TestStore };

/** Distance in px between the tops of the first two rows. */
async function rowSpacing(page: Page): Promise<number> {
  const rows = page.locator("div[data-thread-id]");
  const first = await rows.nth(0).boundingBox();
  const second = await rows.nth(1).boundingBox();
  if (!first || !second) throw new Error("Expected at least two visible rows");
  return second.y - first.y;
}

async function openThread(page: Page, threadId: string): Promise<void> {
  await page.evaluate((id) => {
    const store = window.__ZUSTAND_STORE__;
    const emails = store.getState().emails.filter((e) => e.threadId === id);
    store.setState({
      selectedThreadId: id,
      selectedEmailId: emails[emails.length - 1].id,
      viewMode: "full",
    });
  }, threadId);
}

test.describe("Inbox layout", () => {
  test.describe.configure({ mode: "serial" });
  let electronApp: ElectronApplication;
  let page: Page;

  test.beforeAll(async ({}, testInfo) => {
    const result = await launchElectronApp({ workerIndex: testInfo.workerIndex });
    electronApp = result.app;
    page = result.page;
    await waitForEmailListReady(page);
  });

  test.afterAll(async () => {
    if (electronApp) await closeApp(electronApp);
  });

  test("changing density changes how far apart the rows are", async () => {
    // Set through the store, not Settings: saved settings are shared by parallel workers.
    const setDensity = (inboxDensity: string) =>
      page.evaluate((d) => window.__ZUSTAND_STORE__.setState({ inboxDensity: d }), inboxDensity);

    await setDensity("default");
    await expect.poll(() => rowSpacing(page)).toBe(104);
    await setDensity("compact");
    await expect.poll(() => rowSpacing(page)).toBe(40);
    await setDensity("default");
    await expect.poll(() => rowSpacing(page)).toBe(104);
  });

  test("opening an email with a ready draft keeps the subject on screen", async () => {
    // Single-message threads: nothing above the message is worth scrolling past.
    for (const threadId of ["thread-q4-planning", "thread-bug-report"]) {
      await openThread(page, threadId);
      // The draft editor opening is what makes the thread tall enough to scroll.
      await expect(page.locator("[data-testid='inline-compose']").first()).toBeVisible();
      await expect(page.locator("h1.exo-capsule-title")).toBeInViewport({ ratio: 1 });
    }
  });

  test("snooze works in All Inboxes and undo restores the thread", async () => {
    const threadId = "thread-api-question";
    const accountId = await page.evaluate((id) => {
      const store = window.__ZUSTAND_STORE__;
      store.setState({ currentAccountId: null });
      return store.getState().emails.find((e) => e.threadId === id)?.accountId;
    }, threadId);
    const snoozedAccount = () =>
      page.evaluate(
        (id) => window.__ZUSTAND_STORE__.getState().snoozedThreads.get(id)?.accountId ?? null,
        threadId,
      );

    await openThread(page, threadId);
    await page.locator("button[title='More actions']").first().click();
    await page.locator("button").filter({ hasText: "Snooze" }).last().click();
    await page.locator("button:has-text('Tomorrow')").first().click();
    await expect.poll(snoozedAccount).toBe(accountId);

    await page.locator("button").filter({ hasText: "Undo" }).first().click();
    await expect.poll(snoozedAccount).toBeNull();
  });
});
