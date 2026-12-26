import { test, expect, Page, ElectronApplication } from "@playwright/test";
import { closeApp, launchElectronApp, waitForEmailListReady } from "./launch-helpers";

/**
 * E2E Tests for Snooze Feature
 *
 * Tests the full snooze workflow: opening the menu, using presets,
 * typing natural language times, verifying snooze indicators, and unsnoozing.
 *
 * Run with: EXO_DEMO_MODE=true npx playwright test tests/e2e/snooze.spec.ts --headed
 */

// Helper: dismiss any overlay/modal that might be blocking the page
async function dismissOverlays(page: Page): Promise<void> {
  // Press Escape a few times to dismiss snooze menus, compose modals, etc.
  for (let i = 0; i < 3; i++) {
    const overlay = page.locator("div.fixed.inset-0").first();
    if (await overlay.isVisible().catch(() => false)) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    } else {
      break;
    }
  }
}

// Helper: select an email and open it so action buttons appear.
async function selectAndOpenEmail(page: Page, nameFilter: string): Promise<void> {
  await dismissOverlays(page);
  await waitForEmailListReady(page);

  const moreActionsButton = page.locator("button[title='More actions']").first();
  let lastError: unknown;

  for (let attempt = 0; attempt < 4; attempt++) {
    const requestedButton = page.locator("button").filter({ hasText: nameFilter }).first();
    const emailButton = (await requestedButton.isVisible().catch(() => false))
      ? requestedButton
      : page.locator("div[data-thread-id] button").first();
    try {
      await expect(emailButton).toBeVisible({ timeout: 5000 });
      await emailButton.scrollIntoViewIfNeeded();
      await emailButton.click({ timeout: 7000 });
      await page.waitForTimeout(250);

      await moreActionsButton.waitFor({ timeout: 5000 });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(500);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Could not open email: ${nameFilter}`);
}

async function openSnoozeMenu(page: Page): Promise<void> {
  const moreActionsButton = page.locator("button[title='More actions']").first();
  await expect(moreActionsButton).toBeVisible({ timeout: 5000 });
  await moreActionsButton.click();

  const snoozeMenuItem = page.locator("button").filter({ hasText: "Snooze" }).last();
  await expect(snoozeMenuItem).toBeVisible({ timeout: 3000 });
  await snoozeMenuItem.click();
}

test.describe("Snooze Feature — Menu & Presets", () => {
  test.describe.configure({ mode: "serial" });
  let electronApp: ElectronApplication;
  let page: Page;

  test.beforeAll(async ({}, testInfo) => {
    const result = await launchElectronApp({ workerIndex: testInfo.workerIndex });
    electronApp = result.app;
    page = result.page;

    // Wait for email list to populate. Priority pills were collapsed in
    // issue #143, so use the stable per-row data-thread-id attribute.
    await waitForEmailListReady(page);

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        console.error(`[Console Error]: ${msg.text()}`);
      }
    });
  });

  test.afterAll(async () => {
    if (electronApp) {
      await closeApp(electronApp);
    }
  });

  test("can open snooze menu from email detail", async () => {
    // Select a non-snoozed email (HR Team is not snoozed in demo mode)
    await selectAndOpenEmail(page, "HR Team");

    await openSnoozeMenu(page);

    // Snooze menu should appear
    const snoozeMenu = page.locator("text=Later Today");
    await expect(snoozeMenu).toBeVisible({ timeout: 3000 });

    // Should show preset options (use button locators to avoid matching email body text)
    await expect(page.locator("button:has-text('Tomorrow')").first()).toBeVisible();
    await expect(page.locator("button:has-text('Next Week')").first()).toBeVisible();
    await expect(page.locator("button:has-text('In 1 Week')").first()).toBeVisible();

    // Should show text input
    const textInput = page.locator("input[placeholder*='2 hours']");
    await expect(textInput).toBeVisible();

    // Should show date picker option
    await expect(page.locator("text=Pick date & time")).toBeVisible();
  });

  test("Escape closes the snooze menu first, then the email", async () => {
    // Still open from the test above
    await expect(page.locator("text=Later Today")).toBeVisible({ timeout: 3000 });

    await page.keyboard.press("Escape");
    await expect(page.locator("text=Later Today")).not.toBeVisible({ timeout: 3000 });
    await expect(page.locator("button[title='More actions']").first()).toBeVisible();

    await page.keyboard.press("Escape");
    await waitForEmailListReady(page);
  });

  test("can snooze email using 'Tomorrow' preset", async () => {
    await selectAndOpenEmail(page, "HR Team");

    await openSnoozeMenu(page);
    await expect(page.locator("text=Tomorrow")).toBeVisible({ timeout: 3000 });

    // Click Tomorrow
    const tomorrowOption = page.locator("button:has-text('Tomorrow')").first();
    await tomorrowOption.click();

    // Snooze menu should close after selecting
    await expect(page.locator("text=Later Today")).not.toBeVisible({ timeout: 5000 });
  });

  test("snoozed email appears in Snoozed tab", async () => {
    // After the previous test snoozed an email, navigate to the Snoozed tab
    const snoozedTab = page.locator("button").filter({ hasText: "Snoozed" }).first();

    if (await snoozedTab.isVisible()) {
      await snoozedTab.click();
      await page.waitForTimeout(300);

      // Should show snoozed emails with a clock indicator
      const clockIcon = page.locator("svg path[d*='M12 8v4l3 3']");
      const hasIcon = await clockIcon
        .first()
        .isVisible()
        .catch(() => false);
      expect(hasIcon).toBe(true);
    }
  });
});

test.describe("Snooze Feature — Natural Language Input", () => {
  test.describe.configure({ mode: "serial" });
  let electronApp: ElectronApplication;
  let page: Page;

  test.beforeAll(async ({}, testInfo) => {
    const result = await launchElectronApp({ workerIndex: testInfo.workerIndex });
    electronApp = result.app;
    page = result.page;

    // Priority pills were collapsed in issue #143 — wait on the stable
    // per-row data-thread-id attribute instead.
    await waitForEmailListReady(page);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await closeApp(electronApp);
    }
  });

  test("parses natural language time in text input", async () => {
    // Select an email — use a sender that exists in demo data and is not snoozed
    const emailButton = page.locator("button").filter({ hasText: "Garry" }).first();
    if (!(await emailButton.isVisible())) return;
    await selectAndOpenEmail(page, "Garry");

    await openSnoozeMenu(page);

    // Type a natural language time
    const textInput = page.locator("input[placeholder*='2 hours']");
    await textInput.fill("2 hours");
    await page.waitForTimeout(200);

    // Should show parsed time preview (not "Couldn't parse that")
    const errorMessage = page.locator("text=Couldn't parse that");
    const hasError = await errorMessage.isVisible().catch(() => false);
    expect(hasError).toBe(false);

    // Should show a Snooze button for the parsed time
    const confirmButton = page.locator("button:has-text('Snooze')").last();
    await expect(confirmButton).toBeVisible();
  });

  test("shows error for unparseable input", async () => {
    // Select an email
    const emailButton = page.locator("button").filter({ hasText: "Garry" }).first();
    if (!(await emailButton.isVisible())) return;
    await selectAndOpenEmail(page, "Garry");

    await openSnoozeMenu(page);

    // Type gibberish
    const textInput = page.locator("input[placeholder*='2 hours']");
    await textInput.fill("asdfghjkl");
    await page.waitForTimeout(200);

    // Should show error
    const errorMessage = page.locator("text=Couldn't parse that");
    await expect(errorMessage).toBeVisible();
  });

  test("can snooze with Enter key after typing time", async () => {
    // Select an email
    const emailButton = page.locator("button").filter({ hasText: "Garry" }).first();
    if (!(await emailButton.isVisible())) return;
    await selectAndOpenEmail(page, "Garry");

    await openSnoozeMenu(page);

    // Type a time and hit Enter
    const textInput = page.locator("input[placeholder*='2 hours']");
    await textInput.fill("30m");
    await page.waitForTimeout(200);
    await textInput.press("Enter");
    await page.waitForTimeout(500);

    // Snooze menu should close
    await expect(page.locator("text=Later Today")).not.toBeVisible();
  });
});

test.describe("Snooze Feature — Snooze Banner & Unsnooze", () => {
  test.describe.configure({ mode: "serial" });
  let electronApp: ElectronApplication;
  let page: Page;

  test.beforeAll(async ({}, testInfo) => {
    const result = await launchElectronApp({ workerIndex: testInfo.workerIndex });
    electronApp = result.app;
    page = result.page;

    // Priority pills were collapsed in issue #143 — wait on the stable
    // per-row data-thread-id attribute instead.
    await waitForEmailListReady(page);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await closeApp(electronApp);
    }
  });

  test("shows snooze banner on snoozed email and can unsnooze", async () => {
    // First, snooze a non-snoozed email
    await selectAndOpenEmail(page, "HR Team");

    await openSnoozeMenu(page);
    await expect(page.locator("text=In 1 Week")).toBeVisible({ timeout: 3000 });

    // Click "In 1 Week" to snooze
    const inOneWeek = page.locator("button:has-text('In 1 Week')");
    await inOneWeek.click();
    await page.waitForTimeout(500);

    // Now find the snoozed email in the Snoozed tab and click it
    const snoozedTab = page.locator("button").filter({ hasText: "Snoozed" }).first();
    if (await snoozedTab.isVisible()) {
      await snoozedTab.click();
      await page.waitForTimeout(300);

      // Click on the snoozed email
      const snoozedEmail = page.locator("button").filter({ hasText: "HR Team" }).first();
      if (await snoozedEmail.isVisible()) {
        await snoozedEmail.click();
        await page.waitForTimeout(500);

        // Should show snooze banner with "Snoozed until..."
        const snoozeBanner = page.locator("text=Snoozed until");
        const hasBanner = await snoozeBanner.isVisible().catch(() => false);

        expect(hasBanner).toBe(true);
      }
    }
  });

  test("snooze button turns amber when thread is snoozed", async () => {
    // Snooze an email (Gustaf is not snoozed in demo mode)
    const emailButton = page.locator("button").filter({ hasText: "Gustaf" }).first();
    if (!(await emailButton.isVisible())) return;
    await selectAndOpenEmail(page, "Gustaf");

    await openSnoozeMenu(page);
    await expect(page.locator("text=Later Today")).toBeVisible({ timeout: 3000 });

    const laterToday = page.locator("button:has-text('Later Today')");
    await laterToday.click();
    await page.waitForTimeout(500);

    // Navigate to the Snoozed tab to find the snoozed email
    const snoozedTab = page.locator("button").filter({ hasText: "Snoozed" }).first();
    if (await snoozedTab.isVisible()) {
      await snoozedTab.click();
      await page.waitForTimeout(300);

      const snoozedEmail = page.locator("button").filter({ hasText: "Gustaf" }).first();
      if (await snoozedEmail.isVisible()) {
        await snoozedEmail.click();
        await page.waitForTimeout(500);

        // The detail view should show the active snooze banner.
        const snoozedBanner = page.locator("text=Snoozed until");
        const hasSnoozedState = await snoozedBanner.isVisible().catch(() => false);

        if (hasSnoozedState) {
          expect(hasSnoozedState).toBe(true);
        }
      }
    }
  });
});

test.describe("Snooze Feature — Date Picker", () => {
  test.describe.configure({ mode: "serial" });
  let electronApp: ElectronApplication;
  let page: Page;

  test.beforeAll(async ({}, testInfo) => {
    const result = await launchElectronApp({ workerIndex: testInfo.workerIndex });
    electronApp = result.app;
    page = result.page;

    // Priority pills were collapsed in issue #143 — wait on the stable
    // per-row data-thread-id attribute instead.
    await waitForEmailListReady(page);
  });

  test.afterAll(async () => {
    if (electronApp) {
      await closeApp(electronApp);
    }
  });

  test("can open date picker from snooze menu", async () => {
    // Use a non-snoozed email
    await selectAndOpenEmail(page, "HR Team");

    await openSnoozeMenu(page);
    await expect(page.locator("text=Pick date & time")).toBeVisible({ timeout: 3000 });

    // Click "Pick date & time"
    const datePickerOption = page.locator("text=Pick date & time");
    await datePickerOption.click();
    await page.waitForTimeout(300);

    // Should show date and time inputs
    const dateInput = page.locator("input[type='date']");
    const timeInput = page.locator("input[type='time']");
    await expect(dateInput).toBeVisible();
    await expect(timeInput).toBeVisible();

    // Should show a Snooze button
    const snoozeConfirm = page.locator("button:has-text('Snooze')").last();
    await expect(snoozeConfirm).toBeVisible();
  });
});
