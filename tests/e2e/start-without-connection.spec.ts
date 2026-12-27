import { test, expect } from "@playwright/test";
import { readFileSync } from "fs";
import { closeApp } from "./launch-helpers";
import { installApp, startGoogle } from "./stand-in-for-google";

test("saved mail shows without a connection, and new mail comes once it's back", async ({}, testInfo) => {
  const google = await startGoogle({
    id: "saved1",
    from: "Maya Ortiz <maya@example.com>",
    subject: "Keys for the flat",
    text: "I left the keys with the neighbor.",
  });
  const { saved, start } = installApp(testInfo, google.port);

  let app = await start();
  try {
    // The first start fetches the mail
    const list = (await app.firstWindow()).getByTestId("inbox-rows");
    await expect(list).toContainText("Maya Ortiz", { timeout: 20_000 });
    await closeApp(app);

    google.sayNothing();
    app = await start();
    const page = await app.firstWindow();
    const row = (name: string) => page.locator(".inbox-row", { hasText: name });
    await expect.poll(() => google.asked).not.toHaveLength(0);
    await row("Maya Ortiz").click();
    await expect(page.locator(".inbox-read")).toContainText("I left the keys with the neighbor.");
    await expect(page.getByText("Offline")).toHaveCount(0);

    google.hangUp();
    await expect(page.getByText("Offline")).toBeVisible({ timeout: 20_000 });

    google.receive({
      id: "new1",
      from: "Theo Park <theo@example.com>",
      subject: "Friday",
      text: "Dinner at eight?",
    });
    google.answer();
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(row("Theo Park")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Offline")).toHaveCount(0);

    // The part of the sign-in that lasts isn't in Google's answer, but is still there
    expect(JSON.parse(readFileSync(saved("tokens.json"), "utf8"))).toMatchObject({
      access_token: "fresh",
      refresh_token: "lasting",
    });
  } finally {
    await closeApp(app);
    google.stop();
  }
});
