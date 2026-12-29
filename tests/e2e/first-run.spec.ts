import { test, expect, type ElectronApplication } from "@playwright/test";
import { closeApp } from "./launch-helpers";
import { installApp, startGoogle } from "./stand-in-for-google";

declare const globalThis: { opened: string[] };

/** What the app opens in the browser goes to the test instead. */
async function standInForBrowser(app: ElectronApplication) {
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  const lastOpened = () => app.evaluate(() => globalThis.opened.at(-1) ?? "");
  return {
    lastOpened,
    /** Google's page is open in the browser, and the user says yes there. */
    allow: async (clientId: string) => {
      await expect.poll(lastOpened).toContain(`client_id=${clientId}`);
      const backToTheApp = () =>
        fetch("http://localhost:3847/oauth2callback?code=yes").then(
          ({ ok }) => ok,
          () => false,
        );
      await expect.poll(backToTheApp).toBe(true);
    },
  };
}

test("a new user gets keys from Google, signs in and sees their mail", async ({}, testInfo) => {
  const google = await startGoogle({
    id: "first1",
    from: "Maya Ortiz <maya@example.com>",
    subject: "Keys for the flat",
    text: "I left the keys with the neighbor.",
  });
  const app = await installApp(testInfo, google.port, { isNew: true }).start();
  try {
    const page = await app.firstWindow();
    const browser = await standInForBrowser(app);
    const step = (name: string) => page.getByRole("heading", { level: 1, name });
    const press = (name: string) => page.getByRole("button", { name }).click();
    const giveKeys = async (id: string) => {
      await page.getByLabel("Client ID").fill(id);
      await page.getByLabel("Client Secret").fill("secret");
      await press("Continue");
      await expect(step("Sign in")).toBeVisible();
    };

    await expect(step("Get your keys")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("link", { name: "Google’s setup page" }).click();
    await expect
      .poll(browser.lastOpened)
      .toContain("console.cloud.google.com/auth/overview/personal");

    await giveKeys("mistyped");
    google.refuse("/token", 401, "invalid_client");
    await press("Sign in with Google");
    await browser.allow("mistyped");
    await expect(page.getByText("Google didn’t accept these keys")).toBeVisible();

    await press("Change keys");
    await giveKeys("right");
    google.refuse("/gmail/", 403, {
      code: 403,
      message: "Gmail API has not been used in project 1 before or it is disabled.",
    });
    await press("Sign in with Google");
    await browser.allow("right");
    await page.getByRole("link", { name: "Turn it on" }).click();
    await expect.poll(browser.lastOpened).toContain("apiid=gmail.googleapis.com");

    google.answer();
    await press("Sign in with Google");
    await expect(step("Help improve Exo")).toBeVisible();
    await press("Get started");
    await expect(page.getByTestId("inbox-rows")).toContainText("Maya Ortiz", { timeout: 20_000 });
  } finally {
    await closeApp(app);
    google.stop();
  }
});
