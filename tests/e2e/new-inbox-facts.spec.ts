/**
 * What the new look has ready before anyone goes looking for it: a code, a
 * total, whether a time is free, pictures, an address.
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { closeApp } from "./launch-helpers";
import { launchNewInbox } from "./new-inbox-helpers";

const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test.describe("What an email needs", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let page: Page;

  const tab = (name: string) => page.locator(".inbox-tabs button", { hasText: name });
  const row = (text: string) => page.locator(".inbox-row", { hasText: text }).first();
  const reply = () => page.getByTestId("inline-compose");
  const notice = () => page.getByTestId("inbox-notice");
  const receive = (email: Record<string, string | string[]>) =>
    app.evaluate(({ BrowserWindow }, email) => {
      const usual = {
        accountId: "default",
        to: "me@example.com",
        date: new Date().toISOString(),
        labelIds: ["INBOX"],
      };
      BrowserWindow.getAllWindows()[0].webContents.send("sync:new-emails", {
        accountId: "default",
        emails: [{ ...usual, ...email }],
      });
    }, email);

  test.beforeAll(async ({}, testInfo) => {
    ({ app, page } = await launchNewInbox(testInfo.workerIndex));
  });

  test.afterAll(async () => {
    if (app) await closeApp(app);
  });

  test("a sign-in code shows in the list, and one click copies it", async () => {
    const text = "Your verification code is 482 913. It expires in 10 minutes.";
    await receive({
      id: "code",
      threadId: "code",
      from: "Vercel <noreply@vercel.com>",
      subject: "Sign in to Vercel",
      snippet: text,
      body: `<p>${text}</p>`,
    });
    await row("Code 482 913").click();
    await page.getByRole("button", { name: "Copy 482 913" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe("482913");
  });

  test("a receipt says what it came to, and the parcel is one click away", async () => {
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (url) => void Reflect.set(globalThis, "opened", url);
    });
    await tab("Receipts").click();
    await expect(row("Amazon.com")).toContainText("$189.97");
    await page.getByRole("button", { name: "Track package" }).click();
    await expect
      .poll(() => app.evaluate(() => Reflect.get(globalThis, "opened")))
      .toContain("tracknum=1Z999AA10123456784");
    await tab("Inbox").click();
  });

  test("a time the user can make says so, and one click answers with it", async () => {
    await app.evaluate(({ ipcMain }) => {
      const slot = { start: "2030-01-01T14:00:00Z", end: null, isElsewhere: false, event: null };
      const event = { name: "Design review", start: "2030-01-02T10:30:00Z", end: null };
      const times = new Map([
        [
          "demo-009",
          [
            { ...slot, text: "Tuesday 2pm-3pm PT" },
            { ...slot, text: "Wednesday 10am-11am PT", event },
          ],
        ],
        ["demo-ea-sched-004", [{ ...slot, text: "Wednesday at 10am PT" }]],
      ]);
      ipcMain.removeHandler("calendar:check-times");
      ipcMain.handle("calendar:check-times", (_event, { emailId }: { emailId: string }) => ({
        success: true,
        data: times.get(emailId) ?? [],
      }));
      ipcMain.removeHandler("drafts:refine");
      ipcMain.handle("drafts:refine", (_event, { critique }: { critique: string }) => ({
        success: true,
        data: critique,
      }));
    });
    const free = page.locator("button.exo-note");
    await row("Move Wednesday call to Zoom").click();
    await expect(free).toHaveText(["Free"]);
    await free.click();
    await expect(reply()).toContainText("Wednesday at 10am PT works for me.");

    // Where there is a draft, it is rewritten around the time
    await row("HR Team").click();
    await expect(page.locator(".exo-note")).toHaveCount(2);
    await expect(page.locator(".exo-note").nth(1)).toContainText("Design review");
    await expect(free).toHaveText(["Free"]);
    await free.click();
    await expect(reply()).toContainText("Tuesday 2pm-3pm PT works");
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(reply()).toContainText("I can do the Wednesday 10am-11am slot.");
  });

  test("a drafted answer is gone once the user has answered from somewhere else", async () => {
    await row("On-Call").click();
    await expect(reply()).toContainText("Joining the incident channel");
    const threadId = await row("On-Call").getAttribute("data-thread-id");
    await receive({
      id: "from-the-phone",
      threadId: threadId ?? "",
      from: "me@example.com",
      to: "oncall@acmecorp.com",
      subject: "Re: URGENT: Production issue affecting checkout flow",
      body: "On it.",
      labelIds: ["SENT"],
    });
    await expect(page.locator(".inbox-read")).toContainText("On it.");
    await expect(reply()).toHaveCount(0);
  });

  test("pictures load once asked for, and can be hidden again", async () => {
    await app.evaluate(({ net }, picture) => {
      net.fetch = async () =>
        new Response(Buffer.from(picture, "base64"), { headers: { "content-type": "image/png" } });
    }, PICTURE);
    await row("Garry Tan").click();
    // Until then, an empty drawing keeps each one's place
    const pictures = page.frameLocator(".inbox-read iframe").locator("img:not([src^='data:'])");
    await expect(pictures).toHaveCount(0);
    await page.getByRole("button", { name: "Show pictures" }).click();
    await expect(pictures).toHaveJSProperty("naturalWidth", 1);
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: "Show pictures" })).toBeVisible();
    await expect(pictures).toHaveCount(0);
  });

  test("Enter picks the person whose name was started", async () => {
    await page.keyboard.press("c");
    const to = page.getByTestId("address-input-to");
    await expect(to.locator("input")).toBeFocused();
    await page.keyboard.type("ali");
    const first = page.getByTestId("autocomplete-suggestion").first();
    await expect(first).toContainText("alice");
    await page.keyboard.press("Enter");
    await expect(to.getByTestId("address-chip")).toHaveCount(1);
    await expect(to.getByTestId("address-chip")).toContainText(/alice/i);
    await page.getByRole("button", { name: "Discard" }).click();
  });

  test("a tab keeps the kinds of mail it has when it is edited", async () => {
    await tab("Receipts").click();
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Edit Receipts" }).click();
    const settings = page.getByTestId("settings-panel");
    const kinds = settings.locator("button[aria-pressed='true']");
    const edit = settings.getByRole("button", { name: /^Edit .*Receipts/ });
    await edit.click();
    await expect(kinds).toHaveText([/orders/i, /receipts/i]);
    await settings.getByRole("button", { name: "Save" }).click();
    await edit.click();
    await expect(kinds).toHaveText([/orders/i, /receipts/i]);
    await settings.getByRole("button", { name: "Cancel" }).click();
    await page.keyboard.press("Escape");
    await expect(row("Amazon.com")).toBeVisible();
    await tab("Inbox").click();
  });

  test("a signed-out account can sign in from the list and from settings", async () => {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send("auth:token-expired", {
        accountId: "default",
        email: "me@example.com",
        source: "gmail",
      }),
    );
    const list = page.getByRole("region", { name: "Mail", exact: true });
    await expect(list.getByRole("button", { name: "Sign in" })).toBeVisible();
    await page.keyboard.press("Meta+,");
    await page
      .getByTestId("settings-panel")
      .getByRole("button", { name: /^Accounts/ })
      .click();
    await expect(page.getByTestId("settings-panel")).toContainText("Signed out");
    await expect(
      page.getByTestId("settings-panel").getByRole("button", { name: "Sign in" }),
    ).toBeVisible();
  });
});
