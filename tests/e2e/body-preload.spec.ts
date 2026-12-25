import { test, expect, Page, ElectronApplication } from "@playwright/test";
import { closeApp, launchElectronApp, waitForEmailListReady } from "./launch-helpers";

type TestEmail = { id: string; threadId: string; body: string; date: string };
type TestStore = {
  getState: () => { emails: TestEmail[] };
  setState: (state: Record<string, unknown>) => void;
};

declare const window: { __ZUSTAND_STORE__: TestStore };
declare const globalThis: { requestedBodyIds: string[] };

const EXTRA_THREADS = 300;

test.describe("Message body preload", () => {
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

  test("loads bodies near the screen and selection, not the whole inbox", async () => {
    // Demo emails ship with bodies, so stand in for the database lookup.
    await electronApp.evaluate(({ ipcMain }) => {
      globalThis.requestedBodyIds = [];
      ipcMain.removeHandler("sync:prefetch-bodies");
      ipcMain.handle("sync:prefetch-bodies", (_event, { ids }: { ids: string[] }) => {
        globalThis.requestedBodyIds.push(...ids);
        return { success: true, data: ids.map((id) => ({ id, body: `<p>Body of ${id}</p>` })) };
      });
    });
    const requested = () => electronApp.evaluate(() => globalThis.requestedBodyIds);
    const bodyOf = (id: string) =>
      page.evaluate(
        (emailId) => window.__ZUSTAND_STORE__.getState().emails.find((e) => e.id === emailId)?.body,
        id,
      );

    await page.evaluate((count) => {
      const store = window.__ZUSTAND_STORE__;
      const [template] = store.getState().emails;
      const newest = Date.now();
      store.setState({
        currentSplitId: "__all__",
        emails: Array.from({ length: count }, (_, i) => ({
          ...template,
          id: `bulk-${i}`,
          threadId: `bulk-thread-${i}`,
          body: "",
          date: new Date(newest - i * 60_000).toISOString(),
        })),
      });
    }, EXTRA_THREADS);

    await expect.poll(() => bodyOf("bulk-0")).toBe("<p>Body of bulk-0</p>");
    expect((await requested()).length).toBeLessThan(EXTRA_THREADS / 2);
    expect(await requested()).not.toContain("bulk-250");

    // Reading a thread far down the list readies the ones J and K move to.
    await page.evaluate(() =>
      window.__ZUSTAND_STORE__.setState({
        selectedThreadId: "bulk-thread-250",
        selectedEmailId: "bulk-250",
        viewMode: "full",
      }),
    );
    await expect.poll(() => bodyOf("bulk-251")).toBe("<p>Body of bulk-251</p>");
    await expect.poll(() => bodyOf("bulk-249")).toBe("<p>Body of bulk-249</p>");
    expect((await requested()).length).toBeLessThan(EXTRA_THREADS / 2);
  });
});
