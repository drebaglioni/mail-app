import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { launchElectronApp } from "./launch-helpers";

/** Starts the app in the new look, at the size it opens with on a new computer. */
export async function launchNewInbox(
  workerIndex: number,
): Promise<{ app: ElectronApplication; page: Page }> {
  const { app, page } = await launchElectronApp({
    workerIndex,
    extraEnv: { EXO_INBOX_DESIGN: "new" },
  });
  // How much fits on screen decides whether a reply has been seen
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(1200, 800),
  );
  // Smooth scrolling never finishes in a window that isn't shown
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator('.inbox-row[aria-current="true"]')).toBeVisible({ timeout: 15_000 });
  return { app, page };
}
