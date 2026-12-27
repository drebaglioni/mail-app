/**
 * The new look, used the way a person would: read, answer, clear, sort.
 */
import { test, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { closeApp, launchElectronApp, takeScreenshot } from "./launch-helpers";

test.describe("New inbox", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let page: Page;

  const heading = () => page.locator(".inbox-say h2");
  const openRow = () => page.locator('.inbox-row[aria-current="true"]');
  const openName = () => openRow().locator("b");
  const row = (text: string) => page.locator(".inbox-row", { hasText: text }).first();
  const reply = () => page.getByTestId("inline-compose");
  const notice = () => page.getByTestId("inbox-notice");
  const tab = (name: string) => page.locator(".inbox-tabs button", { hasText: name });
  const group = (name: string) => page.locator(".inbox-group", { hasText: name });
  /**
   * Rows out of sight aren't drawn, so this scrolls until the one wanted is
   * there. The app may still be scrolling to the email it just opened.
   */
  const scrollTo = (end: "top" | "bottom", wanted: Locator) =>
    expect(async () => {
      await page
        .getByTestId("inbox-rows")
        .evaluate((el, end) => el.scrollTo(0, end === "top" ? 0 : el.scrollHeight), end);
      await expect(wanted).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 10_000 });

  /** One typeface, in the three sizes the design has, inside formatted emails too. */
  const expectOneTypeface = async () => {
    const used = await page.evaluate(() => {
      const documents = [
        document,
        ...[...document.querySelectorAll("iframe")].flatMap((frame) => frame.contentDocument ?? []),
      ];
      const styles = documents
        .flatMap((doc) => [...doc.querySelectorAll("body *")])
        .filter(
          (el) =>
            el.getClientRects().length > 0 &&
            [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
        )
        .map((el) => getComputedStyle(el));
      return {
        typefaces: [...new Set(styles.map((style) => style.fontFamily.split(",")[0]))],
        otherSizes: [...new Set(styles.map((style) => style.fontSize))].filter(
          (size) => !["14px", "16px", "22px"].includes(size),
        ),
      };
    });
    expect(used).toEqual({ typefaces: ['"Libre Franklin Variable"'], otherSizes: [] });
  };

  test.beforeAll(async ({}, testInfo) => {
    ({ app, page } = await launchElectronApp({
      workerIndex: testInfo.workerIndex,
      extraEnv: { EXO_INBOX_DESIGN: "new" },
    }));
    // How much fits on screen decides whether a reply has been seen
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1200, 800),
    );
    // Smooth scrolling never finishes in a window that isn't shown
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(heading()).toHaveText("Ten people need you", { timeout: 15000 });
  });

  test.afterAll(async () => {
    if (app) await closeApp(app);
  });

  test("opens on the most pressing person, with their request highlighted", async () => {
    await expect(openName()).toHaveText("Nicolas Dessaigne");
    await expect(openRow()).toContainText("Due today");
    await expect(openRow()).toContainText("Wants the tooltip copy, release notes and webinar date");
    await expect(page.locator(".inbox-read mark")).toContainText("Can you respond by EOD?");
    // A long conversation still starts at its subject
    await expect(page.locator(".inbox-read h1")).toBeInViewport();
    await page.getByRole("button", { name: "5 earlier messages" }).click();
    await expect(page.locator(".inbox-read [data-email-id]")).toHaveCount(6);
  });

  test("a designed email keeps its own layout", async () => {
    await scrollTo("bottom", row("Q3 Quarterly Report"));
    await row("Q3 Quarterly Report").click();
    // Comes from an attribute on the table, not from a style
    await expect(page.frameLocator(".inbox-read iframe").first().locator("td").first()).toHaveCSS(
      "padding",
      "8px",
    );
    await scrollTo("top", row("Surbhi Sarna"));
  });

  test("highlights inside a formatted email, and nothing when it can't tell", async () => {
    await row("Surbhi Sarna").click();
    const formatted = page.frameLocator(".inbox-read iframe").first();
    await expect(formatted.locator("mark")).toHaveText("Please review and share your feedback:");
    await expectOneTypeface();

    // This one asks three things, so no single line stands for it
    await row("Has three questions about rate limits").click();
    await expect(page.locator(".inbox-read h1")).toHaveText("Quick question about API rate limits");
    await expect(page.locator(".inbox-read mark")).toHaveCount(0);
  });

  test("shows what the AI works out while the email is open, if it's in the email", async () => {
    const answer = (wants: string, ask: string) =>
      app.evaluate(
        ({ BrowserWindow }, analysis) =>
          BrowserWindow.getAllWindows()[0].webContents.send("prefetch:email-analyzed", {
            id: "demo-004",
            analysis: { needsReply: true, reason: "", analyzedAt: Date.now(), ...analysis },
          }),
        { wants, ask },
      );
    const mark = page.locator(".inbox-read mark");
    await answer("Asks about batches", "Can we send requests in batches?");
    await expect(openRow()).toContainText("Asks about batches");
    await expect(mark).toHaveCount(0);
    await answer("Asks about endpoints", "Do you have any batch endpoints we could use instead?");
    await expect(mark).toHaveText("Do you have any batch endpoints we could use instead?");
    await answer("Has three questions about rate limits", "");
    await expect(mark).toHaveCount(0);
  });

  test("a drafted reply that was never on screen is shown instead of sent", async () => {
    const send = page.getByTestId("inline-compose-send");
    await expect(send).toContainText("Read reply");
    await page.keyboard.press("Meta+Enter");
    await expect(send).toContainText("Send");
    await expect(page.locator(".inbox-read h1")).toHaveText("Quick question about API rate limits");
    await expect(heading()).toHaveText("Ten people need you");
  });

  test("J and K move through the list", async () => {
    await row("Nicolas Dessaigne").click();
    await page.keyboard.press("j");
    await expect(openName()).toHaveText("On-Call");
    await expect(reply()).toContainText("Joining the incident channel");
    await expectOneTypeface();
    await page.keyboard.press("k");
    await expect(openName()).toHaveText("Nicolas Dessaigne");
  });

  test("forwarding never carries the drafted reply, and going back finds it", async () => {
    await page.keyboard.press("j");
    await expect(reply()).toContainText("Joining the incident channel");
    await page.keyboard.press("f");
    await expect(reply().getByPlaceholder("recipient@example.com")).toBeVisible();
    await expect(reply().locator(".ProseMirror")).not.toContainText("Joining the incident channel");
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: /Reply to everyone/ }).click();
    await expect(reply()).toContainText("Joining the incident channel");
  });

  test("a change asked for in your own words can become a habit", async () => {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("drafts:refine");
      ipcMain.handle("drafts:refine", () => ({ success: true, data: "On my way." }));
    });
    await reply().getByRole("button", { name: "Other" }).click();
    await reply().getByLabel("How should it change?").fill("one line is enough");
    await page.keyboard.press("Enter");
    await expect(reply()).toContainText("On my way.");
    await expect(reply()).not.toContainText("Joining the incident channel");

    await expect(reply().getByLabel("What Exo should remember")).toHaveValue("one line is enough");
    await reply().getByRole("button", { name: "Always do this" }).click();
    await expect(notice()).toContainText("Exo will write that way from now on");
    await notice().getByRole("button", { name: "Undo" }).click();

    await reply().getByRole("button", { name: "Undo rewrite" }).click();
    await expect(reply()).toContainText("Joining the incident channel");
    await page.keyboard.press("Escape");
    await row("Nicolas Dessaigne").click();
  });

  test("archiving opens the next person, and undo brings it back", async () => {
    await page.keyboard.press("e");
    await expect(openName()).toHaveText("On-Call");
    await expect(heading()).toHaveText("Nine people need you");
    await page.keyboard.press("Meta+z");
    await expect(heading()).toHaveText("Ten people need you");
  });

  test("snoozing checked emails leaves the open one where it is", async () => {
    await row("Nicolas Dessaigne").click();
    await row("Dalton Caldwell").click({ modifiers: ["Meta"] });
    await row("Kevin Hale").click({ modifiers: ["Meta"] });
    await expect(page.getByRole("toolbar", { name: "Selected emails" })).toContainText(
      "2 selected",
    );
    await page.keyboard.press("h");
    await page.getByRole("menuitem", { name: /^Tomorrow/ }).click();
    await expect(heading()).toHaveText("Eight people need you");
    await expect(openName()).toHaveText("Nicolas Dessaigne");
    await page.keyboard.press("Meta+z");
    await expect(heading()).toHaveText("Ten people need you");
  });

  test("search results stand beside the email, and closing them comes back", async () => {
    await page.keyboard.press("/");
    await page.getByRole("textbox", { name: "Search your mail" }).fill("mockups");
    await page.keyboard.press("Enter");
    const results = page.getByRole("region", { name: "Search results" });
    await expect(results.locator(".inbox-row").first()).toContainText("Surbhi Sarna");
    await expect(page.locator(".inbox-read h1")).toContainText("Landing Page Mockups");
    await expectOneTypeface();
    await results.getByRole("button", { name: "Close search" }).click();
    await expect(heading()).toHaveText("Ten people need you");
  });

  test("the AI answers in the box it was asked in", async () => {
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      ipcMain.removeHandler("agent:run");
      ipcMain.handle(
        "agent:run",
        (_event, { taskId, providerIds }: { taskId: string; providerIds: string[] }) => {
          const say = (event: Record<string, string>) =>
            BrowserWindow.getAllWindows()[0].webContents.send("agent:event", {
              taskId,
              event: { ...event, providerId: providerIds[0] },
            });
          setTimeout(() => {
            say({ type: "text_delta", text: "Friday at 3pm is free." });
            say({ type: "done", summary: "" });
          }, 50);
          return { success: true, data: { taskId } };
        },
      );
    });
    await page.keyboard.press("Meta+j");
    const box = page.getByRole("dialog", { name: "Ask the AI" });
    await box.getByRole("textbox").fill("when am I free?");
    await page.keyboard.press("Enter");
    await expect(box).toContainText("Friday at 3pm is free.");
    await expectOneTypeface();
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
  });

  test("finding words on the page doesn't count the ones just typed", async () => {
    await page.keyboard.press("ControlOrMeta+f");
    const count = page.getByTestId("find-bar-count");
    await page.getByTestId("find-bar-input").fill("Can you respond by EOD");
    await expect(count).toHaveText("1 of 1");
    await page.getByTestId("find-bar-input").fill("zebra crossing");
    await expect(count).toHaveText("No matches");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("find-bar")).toHaveCount(0);
  });

  test("an email left half-written is kept, until it is discarded", async () => {
    await page.keyboard.press("c");
    await page.getByPlaceholder("Subject").fill("Lunch on Thursday");
    await row("Nicolas Dessaigne").click();
    await expect(page.locator(".inbox-read h1")).toContainText("Launch Readiness Review");
    await scrollTo("bottom", row("Lunch on Thursday"));
    await row("Lunch on Thursday").click();
    await expect(page.getByPlaceholder("Subject")).toHaveValue("Lunch on Thursday");
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByPlaceholder("Subject")).toHaveCount(0);
    await expect(page.locator(".inbox-row", { hasText: "Lunch on Thursday" })).toHaveCount(0);
  });

  test("a ready reply sends from the keyboard and opens the next person", async () => {
    await scrollTo("top", row("On-Call"));
    await row("On-Call").click();
    await expect(reply()).toContainText("Joining the incident channel");
    await page.keyboard.press("Meta+Enter");
    await expect(openName()).toHaveText("Diana Hu");

    // Undo comes back to the reply as it was
    await page.getByText("Message sent.").locator("..").getByText("Undo").click();
    await expect(openName()).toHaveText("On-Call");
    await expect(reply()).toContainText("Joining the incident channel");
    await expect(heading()).toHaveText("Ten people need you");

    await page.keyboard.press("Meta+Enter");
    await expect(openName()).toHaveText("Diana Hu");
    await expect(heading()).toHaveText("Nine people need you");
  });

  test("Escape closes the snooze menu, not the email behind it", async () => {
    await page.keyboard.press("h");
    const snooze = page.getByRole("menu", { name: "Snooze" });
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
    // Folded away, but named, so a mistake can be spotted without opening it
    await scrollTo("bottom", group("Good to know"));
    await expect(group("Good to know")).toContainText("Diana Hu");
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
    // Moves outlive the app, so without this the next run would start with it
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(tab("Travel")).toHaveText("Travel");
    await tab("Inbox").click();
  });

  test("mail that can wait is one line per kind, and clears in one click", async () => {
    await scrollTo("bottom", group("You replied"));
    const replied = group("You replied").getByRole("button").first();
    await replied.click();
    await expect(row("On-Call")).toBeVisible();
    await replied.click();
    await expect(page.locator(".inbox-row", { hasText: "On-Call" })).toHaveCount(0);
    await group("Newsletters").hover();
    await page.getByRole("button", { name: "Archive all in Newsletters" }).click();
    await expect(group("Newsletters")).toHaveCount(0);
  });

  test("a described tab shows what it would hold before it is made, and can be removed", async () => {
    await page.getByRole("button", { name: "Make a new tab" }).click();
    const dialog = page.getByRole("dialog", { name: "Make a new tab" });
    await dialog.getByLabel("What should go in this tab?").fill("anything from GitHub");
    await page.keyboard.press("Enter");
    // No AI in tests, so it says it is matching words only
    await expect(dialog).toContainText("exact words");
    await expect(dialog).toContainText("1 email would land here now");
    await expectOneTypeface();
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
    // Someone may be waiting in mail Exo hasn't read yet, so it doesn't say so too early
    await expect(heading()).toHaveText("Not sorted yet");
    await expect(page.getByTestId("inbox-clear")).toHaveCount(0);
    await row("Q3 Quarterly Report").click();
    await page.keyboard.press("e");
    await expect(heading()).toHaveText("All clear");
    await expect(page.getByTestId("inbox-clear")).toContainText("Nobody needs you right now");
    await takeScreenshot(app, page, "new-inbox-clear");
  });

  test("settings switch back to the classic look", async () => {
    await page.keyboard.press("Meta+,");
    await expectOneTypeface();
    await page.getByRole("button", { name: "Classic", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".inbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /People/ }).first()).toBeVisible();
  });
});
