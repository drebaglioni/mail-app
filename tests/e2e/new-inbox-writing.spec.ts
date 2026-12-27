/**
 * Writing in the new look: what is typed goes into the text, whatever else is
 * pressed around it, until Escape.
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { writeFileSync } from "fs";
import { closeApp } from "./launch-helpers";
import { launchNewInbox } from "./new-inbox-helpers";

test.describe("Writing", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let page: Page;

  const text = () => page.locator(".inbox-writing .ProseMirror");
  const reply = () => page.getByTestId("inline-compose");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const openName = () => page.locator('.inbox-row[aria-current="true"] b');
  const clickUnderText = async (by: number) => {
    const box = await text().boundingBox();
    if (!box) throw new Error("No text on screen");
    await page.mouse.click(box.x + 300, box.y + box.height + by);
  };

  test.beforeAll(async ({}, testInfo) => {
    ({ app, page } = await launchNewInbox(testInfo.workerIndex));
    const file = testInfo.outputPath("plan.txt");
    writeFileSync(file, "Two rooms and a balcony");
    await app.evaluate(
      ({ dialog }, filePaths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
      },
      [file],
    );
  });

  test.afterAll(async () => {
    if (app) await closeApp(app);
  });

  test("the cursor stays in the text, whatever is pressed around it", async () => {
    await page.keyboard.press("r");
    await expect(text()).toBeFocused();
    await page.keyboard.type("Copy");
    await button("Attach").click();
    await expect(reply()).toContainText("plan.txt");
    await page.keyboard.type(" and");
    await button("Remove plan.txt").click();
    await page.keyboard.type(" notes");

    // A menu with a field of its own takes the cursor, and gives it back
    await button("Send later").click();
    await expect(page.getByRole("menu").getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.keyboard.type(" come");

    // The empty page under the text belongs to it
    await page.keyboard.press("Home");
    await clickUnderText(6);
    await page.keyboard.type(" today.");
    await expect(text()).toHaveText("Copy and notes come today.");
  });

  test("letters aren't shortcuts on the buttons next to a text", async () => {
    const name = await openName().textContent();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("inline-compose-send")).toBeFocused();
    await page.keyboard.press("e");
    await page.keyboard.press("Tab");
    await expect(button("Rewrite")).toBeFocused();
    await expect(openName()).toHaveText(name ?? "");
    await expect(text()).toHaveText("Copy and notes come today.");
  });

  test("Escape stops writing, and then letters are shortcuts again", async () => {
    await text().click();
    await page.keyboard.press("Escape");
    await expect(text()).toHaveCount(0);
    await expect(reply()).toContainText("Copy and notes come today.");
    const name = await openName().textContent();
    await page.keyboard.press("j");
    await expect(openName()).not.toHaveText(name ?? "");
    await page.keyboard.press("k");
    await expect(reply()).toContainText("Copy and notes come today.");
  });

  test("who a reply goes to is kept when another email is opened", async () => {
    const people = page.getByTestId("inline-reply-summary");
    await people.click();
    await page.getByTestId("address-input-cc").locator("input").fill("sam@example.com");
    await page.keyboard.press("Enter");
    await expect(people).toContainText("sam");
    await page.keyboard.press("Escape");
    const name = await openName().textContent();
    await page.keyboard.press("j");
    await expect(openName()).not.toHaveText(name ?? "");
    await page.keyboard.press("k");
    await expect(openName()).toHaveText(name ?? "");
    await expect(people).toContainText("sam");
  });

  test("a snippet fills in the name of the person the email is to", async () => {
    await page.keyboard.press("Meta+,");
    const settings = page.getByTestId("settings-panel");
    await settings.getByRole("button", { name: "Snippets" }).click();
    await settings.getByRole("button", { name: "New snippet" }).click();
    await settings.getByPlaceholder("Meeting follow-up").fill("Thanks");
    await settings.getByPlaceholder("Hi {first_name},").fill("Thank you, {first_name}!");
    await settings.getByRole("button", { name: "Save" }).click();
    await expect(settings).toContainText("Thank you, {first_name}!");
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);

    await page.keyboard.press("c");
    await page.getByTestId("address-input-to").locator("input").fill("bob@example.com");
    await page.keyboard.press("Enter");
    await text().click();
    await page.keyboard.type(";tha");
    const snippets = page.locator(".exo-suggestions");
    await expect(snippets).toContainText("Thanks");

    // Escape closes the list, not the email
    await page.keyboard.press("Escape");
    await expect(snippets).toHaveCount(0);
    await expect(text()).toHaveText(";tha");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(";tha");
    await expect(snippets).toContainText("Thanks");
    await page.keyboard.press("Enter");
    await expect(text()).toHaveText("Thank you, Bob!");
    await page.getByLabel("Subject").click();
    await clickUnderText(60);
    await page.keyboard.type(" See you soon.");
    await expect(text()).toHaveText("Thank you, Bob! See you soon.");
  });

  test("Escape in the text of a new email closes it, and keeps it", async () => {
    await page.keyboard.press("Escape");
    await expect(text()).toHaveCount(0);
    const draft = page.locator(".inbox-row", { hasText: "Thank you, Bob!" });
    await expect(async () => {
      await page.getByTestId("inbox-rows").evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(draft).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await draft.click();
    await expect(text()).toHaveText("Thank you, Bob! See you soon.");
  });
});
