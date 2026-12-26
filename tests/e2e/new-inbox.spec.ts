/**
 * The new look, used the way a person would: read, answer, clear, sort.
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { closeApp, launchElectronApp, takeScreenshot } from "./launch-helpers";

test.describe("New inbox", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let page: Page;

  const heading = () => page.locator(".inbox-say h2");
  const openRow = () => page.locator('.inbox-row[aria-current="true"]');
  const openName = () => openRow().locator("b");
  const row = (name: string) => page.locator(".inbox-row", { hasText: name }).first();
  const notice = () => page.getByTestId("inbox-notice");
  const tab = (name: string) => page.locator(".inbox-tabs button", { hasText: name });

  test.beforeAll(async ({}, testInfo) => {
    ({ app, page } = await launchElectronApp({
      workerIndex: testInfo.workerIndex,
      extraEnv: { EXO_INBOX_DESIGN: "new" },
    }));
    await expect(heading()).toHaveText("Ten people need you", { timeout: 15000 });
  });

  test.afterAll(async () => {
    if (app) await closeApp(app);
  });

  test("opens on the most pressing person, saying what they want", async () => {
    await expect(openName()).toHaveText("Nicolas Dessaigne");
    await expect(page.locator(".inbox-ask")).toContainText("tooltip copy, release notes");
    // A long conversation still starts at its subject
    await expect(page.locator(".inbox-read h1")).toBeInViewport();
    await page.getByRole("button", { name: "5 earlier messages" }).click();
    await expect(page.locator(".inbox-messages [data-email-id]")).toHaveCount(6);
  });

  test("J and K move through the list", async () => {
    await page.keyboard.press("j");
    await expect(openName()).toHaveText("On-Call");
    await expect(page.getByTestId("inline-compose")).toContainText("Joining the incident channel");
    await page.keyboard.press("k");
    await expect(openName()).toHaveText("Nicolas Dessaigne");
  });

  test("forwarding never carries the drafted reply, and going back finds it", async () => {
    await page.keyboard.press("j");
    const reply = page.getByTestId("inline-compose");
    await expect(reply).toContainText("Joining the incident channel");
    await page.keyboard.press("f");
    await expect(reply.getByPlaceholder("recipient@example.com")).toBeVisible();
    await expect(reply.locator(".ProseMirror")).not.toContainText("Joining the incident channel");
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: /Reply to everyone/ }).click();
    await expect(reply).toContainText("Joining the incident channel");
    await page.keyboard.press("k");
    await expect(openName()).toHaveText("Nicolas Dessaigne");
  });

  test("archiving opens the next person, and undo brings it back", async () => {
    await page.keyboard.press("e");
    await expect(openName()).toHaveText("On-Call");
    await expect(heading()).toHaveText("Nine people need you");
    await page.keyboard.press("Meta+z");
    await expect(heading()).toHaveText("Ten people need you");
  });

  test("a ready reply sends from the keyboard and opens the next person", async () => {
    await row("On-Call").click();
    await expect(page.getByTestId("inline-compose")).toContainText("Joining the incident channel");
    await page.keyboard.press("Meta+Enter");
    await expect(openName()).toHaveText("Diana Hu");

    // Undo comes back to the reply as it was
    await page.getByText("Message sent.").locator("..").getByText("Undo").click();
    await expect(openName()).toHaveText("On-Call");
    await expect(page.getByTestId("inline-compose")).toContainText("Joining the incident channel");
    await expect(heading()).toHaveText("Ten people need you");

    await page.keyboard.press("Meta+Enter");
    await expect(openName()).toHaveText("Diana Hu");
    await expect(heading()).toHaveText("Nine people need you");
    await expect(page.locator(".inbox-group", { hasText: "You replied" })).toContainText("On-Call");
  });

  test("Escape closes the snooze menu, not the email behind it", async () => {
    await page.keyboard.press("h");
    const snooze = page.getByPlaceholder(/tomorrow 3pm/);
    await expect(snooze).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(snooze).toHaveCount(0);
    await expect(openName()).toHaveText("Diana Hu");
  });

  test("I corrects a wrong call, and can be undone", async () => {
    await page.keyboard.press("i");
    await expect(notice()).toContainText("Diana Hu doesn’t need you");
    await expect(heading()).toHaveText("Eight people need you");
    await expect(openName()).toHaveText("Gustaf Alströmer");
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(heading()).toHaveText("Nine people need you");
    await expect(openName()).toHaveText("Diana Hu");
  });

  test("V moves an email to a tab without hiding that it needs a reply", async () => {
    await page.keyboard.press("v");
    await expect(page.getByRole("menu", { name: "Move to" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Travel" }).click();
    await expect(notice()).toContainText("Added to Travel. It stays here too");
    await expect(heading()).toHaveText("Nine people need you");
    await tab("Travel").click();
    await expect(page.locator(".inbox-row b")).toHaveText(["Diana Hu"]);
    await tab("Inbox").click();
  });

  test("a group of automated mail clears in one click", async () => {
    await page.getByTestId("inbox-rows").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const newsletters = page.locator(".inbox-group", { hasText: "Newsletters" });
    await newsletters.getByRole("button", { name: "Archive all in Newsletters" }).click();
    await expect(newsletters).toHaveCount(0);
  });

  test("a described tab shows what it would hold before it is made, and can be removed", async () => {
    await page.getByRole("button", { name: "Make a new tab" }).click();
    const dialog = page.getByRole("dialog", { name: "Make a new tab" });
    await dialog.getByLabel("What should go in this tab?").fill("anything from GitHub");
    await page.keyboard.press("Enter");
    // No AI in tests, so it says it is matching words only
    await expect(dialog).toContainText("exact words");
    await expect(dialog.locator(".inbox-row")).toHaveCount(1);
    await dialog.getByRole("button", { name: "Make this tab" }).click();

    await expect(heading()).toHaveText("Github");
    await expect(page.locator(".inbox-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Remove this tab" }).click();
    await expect(tab("Github")).toHaveCount(0);
    await expect(heading()).toHaveText("Nine people need you");
  });

  test("Escape closes the new tab box wherever the cursor is", async () => {
    await page.getByRole("button", { name: "Make a new tab" }).click();
    const dialog = page.getByRole("dialog", { name: "Make a new tab" });
    await dialog.getByLabel("What should go in this tab?").fill("invoices");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "Make this tab" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("answering everyone ends on a clear screen", async () => {
    // Clicking the tab that is already open leaves the email open
    await tab("Inbox").click();
    await expect(openRow()).toBeVisible();
    // The tab counts emails; the heading counts people, and some wrote twice
    const count = tab("Inbox").locator("span");
    for (let left = Number(await count.textContent()); left > 0; left--) {
      await expect(count).toHaveText(String(left));
      await page.keyboard.press("e");
    }
    await expect(page.getByTestId("inbox-clear")).toContainText("Nobody needs you right now");
    await takeScreenshot(app, page, "new-inbox-clear");
  });

  test("settings switch back to the classic look", async () => {
    await page.keyboard.press("Meta+,");
    await page.getByRole("button", { name: "Classic", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".inbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /People/ }).first()).toBeVisible();
  });
});
