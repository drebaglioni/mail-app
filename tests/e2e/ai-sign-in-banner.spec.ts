import { test, expect, Page, ElectronApplication } from "@playwright/test";
import { closeApp, launchElectronApp, waitForEmailListReady } from "./launch-helpers";

test.describe("AI sign-in banner", () => {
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

  // Demo mode always reports a working sign-in, so stand in for the real check.
  const reportProblem = (aiProblem: string | null) =>
    electronApp.evaluate(({ ipcMain }, problem) => {
      ipcMain.removeHandler("gmail:check-auth");
      ipcMain.handle("gmail:check-auth", () => ({
        success: true,
        data: { hasCredentials: true, hasTokens: true, aiProblem: problem },
      }));
    }, aiProblem);

  test("says why AI is off, links to the fix, and clears itself once signed in", async () => {
    const banner = page.getByRole("status").filter({ hasText: "AI features are off" });
    await expect(banner).toHaveCount(0);

    await reportProblem("Not signed in with your plan.");
    await page.reload();
    await expect(banner).toContainText("Not signed in with your plan.");

    await banner.getByRole("button", { name: "Open AI settings" }).click();
    await expect(page.getByRole("button", { name: "ChatGPT plan" })).toBeVisible();
    await page.keyboard.press("Escape");

    await reportProblem(null);
    await expect(banner).toHaveCount(0, { timeout: 15_000 });
  });
});
