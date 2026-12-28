/**
 * The new look, used the way a person would: read, answer, clear, sort.
 */
import { test, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { closeApp, takeScreenshot } from "./launch-helpers";
import { launchNewInbox } from "./new-inbox-helpers";

test.describe("New inbox", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let page: Page;

  const tab = (name: string) => page.locator(".inbox-tabs button", { hasText: name });
  /** How many conversations are waiting for an answer. */
  const waiting = () => tab("Inbox").locator("span");
  const title = () => page.locator(".inbox-page h1");
  const openRow = () => page.locator('.inbox-row[aria-current="true"]');
  const openName = () => openRow().locator("b");
  const row = (text: string) => page.locator(".inbox-row", { hasText: text }).first();
  const mark = () => page.locator(".inbox-read mark");
  const reply = () => page.getByTestId("inline-compose");
  const send = () => page.getByTestId("inline-compose-send");
  const notice = () => page.getByTestId("inbox-notice");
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

  /** One typeface, in the three sizes the design has, inside what people typed too. */
  const expectOneTypeface = async () => {
    const used = await page.evaluate(() => {
      const within = (root: Document | ShadowRoot): Element[] =>
        [...root.querySelectorAll("*")].flatMap((el) =>
          el.shadowRoot ? [el, ...within(el.shadowRoot)] : el,
        );
      const styles = within(document)
        .filter(
          (el) =>
            el.getClientRects().length > 0 &&
            [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
        )
        .map((el) => getComputedStyle(el));
      return {
        typefaces: [...new Set(styles.map((style) => style.fontFamily.split(",")[0]))],
        sizes: [...new Set(styles.map((style) => style.fontSize))].sort(),
      };
    });
    expect(used.typefaces).toEqual(['"Instrument Sans Variable"']);
    expect(["13px", "15px", "24px"]).toEqual(expect.arrayContaining(used.sizes));
  };

  test.beforeAll(async ({}, testInfo) => {
    ({ app, page } = await launchNewInbox(testInfo.workerIndex));
    await expect(waiting()).toHaveText("12");
  });

  test.afterAll(async () => {
    if (app) await closeApp(app);
  });

  test("opens on the most pressing person, with their request highlighted", async () => {
    await expect(openName()).toHaveText("Nicolas Dessaigne");
    // Sent six hours ago and due by the end of that day, which can be yesterday
    await expect(openRow()).toContainText(/Today|Overdue/);
    await expect(openRow()).toContainText("Send copy, release notes, webinar date");
    await expect(mark()).toContainText("Can you respond by EOD?");
    await expectOneTypeface();
    // A long conversation still starts at its subject
    await expect(title()).toBeInViewport();
    await page.getByRole("button", { name: /^5 earlier/ }).click();
    await expect(page.locator(".inbox-read [data-email-id]")).toHaveCount(6);
  });

  test("a designed email keeps its own layout", async () => {
    await scrollTo("bottom", row("Q3 Quarterly Report"));
    await row("Q3 Quarterly Report").click();
    // Comes from an attribute on the table, not from a style
    await expect(page.frameLocator(".inbox-read iframe").locator("td").first()).toHaveCSS(
      "padding",
      "8px",
    );
    await scrollTo("top", row("Surbhi Sarna"));
  });

  test("highlights inside a formatted email, and nothing when it can't tell", async () => {
    await row("Surbhi Sarna").click();
    await expect(mark()).toHaveText("Please review and share your feedback:");
    await expectOneTypeface();

    // This one asks three things, so no single line stands for it
    await row("Answer 3 questions on rate limits").click();
    await expect(title()).toHaveText("Quick question about API rate limits");
    await expect(mark()).toHaveCount(0);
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
    await answer("Answer about batches", "Can we send requests in batches?");
    await expect(openRow()).toContainText("Answer about batches");
    await expect(mark()).toHaveCount(0);
    await answer("Answer about endpoints", "Do you have any batch endpoints we could use instead?");
    await expect(mark()).toHaveText("Do you have any batch endpoints we could use instead?");
    await answer("Answer 3 questions on rate limits", "");
    await expect(mark()).toHaveCount(0);
  });

  test("a drafted reply that isn't all on screen is shown instead of sent", async () => {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1200, 600),
    );
    await row("On-Call").click();
    await expect(send()).toHaveText("Show all");
    await page.keyboard.press("Meta+Enter");
    await expect(send()).toHaveText("Send");
    await expect(openName()).toHaveText("On-Call");
    await expect(waiting()).toHaveText("12");
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1200, 800),
    );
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
    await expect(page.getByTestId("inline-reply-summary")).toContainText("Forward");
    await expect(reply().locator(".ProseMirror")).not.toContainText("Joining the incident channel");
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByTestId("inline-reply-summary")).toContainText("Draft");
    await expect(reply()).toContainText("Joining the incident channel");
  });

  test("a reply is rewritten the way it's asked, which can be undone or become a habit", async () => {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("drafts:refine");
      ipcMain.handle("drafts:refine", () => ({ success: true, data: "On my way." }));
    });
    const rewrite = async () => {
      await page.getByRole("button", { name: "Rewrite" }).click();
      await page.getByLabel("Say what to change").fill("one line is enough");
      await page.keyboard.press("Enter");
      await expect(reply()).toContainText("On my way.");
      await expect(notice()).toContainText("Rewritten");
    };
    await row("Kevin Hale").click();
    await expect(reply()).toContainText("Great to e-meet you");
    await rewrite();
    await expect(reply()).not.toContainText("Great to e-meet you");
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(reply()).toContainText("Great to e-meet you");

    await rewrite();
    await notice().getByRole("button", { name: "Always do this" }).click();
    await expect(notice()).toContainText("Saved for");
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(notice()).toHaveCount(0);
  });

  test("archiving opens the next person, and undo brings it back", async () => {
    await row("Nicolas Dessaigne").click();
    await page.keyboard.press("e");
    await expect(openName()).toHaveText("On-Call");
    await expect(waiting()).toHaveText("11");
    await page.keyboard.press("Meta+z");
    await expect(waiting()).toHaveText("12");
  });

  test("snoozing checked emails leaves the open one where it is", async () => {
    await row("Nicolas Dessaigne").click();
    await row("Dalton Caldwell").click({ modifiers: ["Meta"] });
    await row("Kevin Hale").click({ modifiers: ["Meta"] });
    await expect(title()).toHaveText("2 selected");
    await page.keyboard.press("h");
    await page.getByRole("menuitem", { name: /^Tomorrow/ }).click();
    await expect(waiting()).toHaveText("10");
    await expect(openName()).toHaveText("Nicolas Dessaigne");
    await page.keyboard.press("Meta+z");
    await expect(waiting()).toHaveText("12");
  });

  test("search finds as you type, Enter opens the first, and closing it comes back", async () => {
    await page.keyboard.press("/");
    await page.getByRole("textbox", { name: "Search" }).fill("mockups");
    const results = page.getByRole("region", { name: "Search results" });
    await expect(results.locator(".inbox-row").first()).toContainText("Surbhi Sarna");
    await expect(results.locator("mark").first()).toHaveText(/mockups/i);
    await page.keyboard.press("Enter");
    await expect(title()).toContainText("Landing Page Mockups");
    await expectOneTypeface();
    await page.getByRole("button", { name: "Close" }).click();
    await expect(waiting()).toHaveText("12");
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
    const box = page.getByRole("dialog", { name: "Ask AI" });
    await box.getByRole("textbox").fill("when am I free?");
    await page.keyboard.press("Enter");
    await expect(box).toContainText("Friday at 3pm is free.");
    await expectOneTypeface();
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
  });

  test("finding words on the page doesn't count the ones just typed", async () => {
    await row("Nicolas Dessaigne").click();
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
    await page.getByLabel("Subject").fill("Lunch on Thursday");
    await row("Nicolas Dessaigne").click();
    await expect(title()).toContainText("Launch Readiness Review");
    await scrollTo("bottom", row("Lunch on Thursday"));
    await row("Lunch on Thursday").click();
    await expect(page.getByLabel("Subject")).toHaveValue("Lunch on Thursday");
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByLabel("Subject")).toHaveCount(0);
    await expect(page.locator(".inbox-row", { hasText: "Lunch on Thursday" })).toHaveCount(0);
  });

  test("a ready reply sends from the keyboard and opens the next person", async () => {
    await scrollTo("top", row("On-Call"));
    await row("On-Call").click();
    await expect(reply()).toContainText("Joining the incident channel");
    await expect(send()).toHaveText("Send");
    await page.keyboard.press("Meta+Enter");
    await expect(openName()).toHaveText("Diana Hu");

    // Undo comes back to the reply as it was
    const sent = page.locator(".exo-toast", { hasText: "Sent" });
    await sent.getByRole("button", { name: "Undo" }).click();
    await expect(openName()).toHaveText("On-Call");
    await expect(reply()).toContainText("Joining the incident channel");
    await expect(waiting()).toHaveText("12");

    await page.keyboard.press("Meta+Enter");
    await expect(openName()).toHaveText("Diana Hu");
    await expect(waiting()).toHaveText("11");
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
    await expect(notice()).toContainText("Marked as no reply needed");
    await expect(waiting()).toHaveText("10");
    await expect(openName()).toHaveText("Gustaf Alströmer");
    // Still in the list, so a mistake can be spotted
    await scrollTo("bottom", row("Diana Hu"));
    await expect(row("Diana Hu")).toHaveAttribute("data-quiet", "true");
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(waiting()).toHaveText("11");
    await expect(openName()).toHaveText("Diana Hu");
  });

  test("V moves an email to a tab without hiding that it needs a reply", async () => {
    await page.keyboard.press("v");
    await expect(page.getByRole("menu", { name: "Move to" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Travel" }).click();
    await expect(notice()).toContainText("Also in Travel");
    await expect(waiting()).toHaveText("11");
    await tab("Travel").click();
    await expect(page.locator(".inbox-row b")).toHaveText(["Diana Hu"]);
    // Moves outlive the app, so without this the next run would start with it
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(tab("Travel")).toHaveText("Travel");
    await tab("Inbox").click();
  });

  test("a tab opens its first email", async () => {
    await tab("Receipts").click();
    await expect(openName()).toHaveText("Amazon.com");
    await expect(title()).toHaveText("Your Amazon order has shipped!");
    await tab("Inbox").click();
  });

  test("mail that can wait is one line per kind, and clears in one click", async () => {
    await scrollTo("bottom", group("Replied"));
    const replied = group("Replied").getByRole("button").first();
    await replied.click();
    await expect(row("On-Call")).toBeVisible();
    await replied.click();
    await expect(page.locator(".inbox-row b", { hasText: "On-Call" })).toHaveCount(0);
    await group("Newsletters").hover();
    await page.getByRole("button", { name: "Archive all in Newsletters" }).click();
    await expect(group("Newsletters")).toHaveCount(0);
  });

  test("a described tab shows what it would hold before it is made, and can be removed", async () => {
    await page.getByRole("button", { name: "New tab" }).click();
    const form = page.getByRole("form", { name: "New tab" });
    await form.getByLabel("For").fill("anything from GitHub");
    await page.keyboard.press("Enter");
    // No AI in tests, so it says it is matching words only
    await expect(form).toContainText("Only these exact words match");
    await expect(form).toContainText("CI workflow failed on main");
    await expectOneTypeface();
    await form.getByRole("button", { name: "Create" }).click();

    await expect(tab("Github")).toHaveAttribute("aria-current", "true");
    await expect(page.locator(".inbox-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Remove Github" }).click();
    await expect(tab("Github")).toHaveCount(0);
    await expect(waiting()).toHaveText("11");
  });

  test("Escape closes the new tab page wherever the cursor is", async () => {
    await page.getByRole("button", { name: "New tab" }).click();
    const form = page.getByRole("form", { name: "New tab" });
    await form.getByLabel("For").fill("invoices");
    await page.keyboard.press("Enter");
    await expect(form.getByRole("button", { name: "Create" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  });

  test("answering everyone ends on a page that says so", async () => {
    await tab("Inbox").click();
    await scrollTo("top", row("Nicolas Dessaigne"));
    await row("Nicolas Dessaigne").click();
    for (let left = Number(await waiting().textContent()); left > 0; left--) {
      await expect(waiting()).toHaveText(String(left));
      await page.keyboard.press("e");
    }
    await expect(waiting()).toHaveCount(0);

    // One email of the sample mail was never sorted, so nobody knows about that one
    await expect(title()).toHaveText("1 email not sorted yet");
    await row("Q3 Quarterly Report").click();
    await page.keyboard.press("e");
    await page.keyboard.press("Escape");
    await expect(title()).toHaveText("No replies needed");
    await takeScreenshot(app, page, "new-inbox-clear");
  });

  test("settings switch back to the classic look", async () => {
    await page.keyboard.press("Meta+,");
    await expect(page.getByTestId("settings-panel")).toBeVisible();
    await expectOneTypeface();
    await page.getByRole("button", { name: "Classic", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".inbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /People/ }).first()).toBeVisible();
  });
});
