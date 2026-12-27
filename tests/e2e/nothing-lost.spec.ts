/**
 * What the app has said is sent or done has to happen, and what was being
 * written has to be there again, also when the app is closed in the middle.
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { rmSync, writeFileSync } from "fs";
import path from "path";
import { closeApp } from "./launch-helpers";
import { installApp, startGoogle } from "./stand-in-for-google";

const KEYS = {
  id: "keys1",
  from: "Maya Ortiz <maya@example.com>",
  subject: "Keys for the flat",
  text: "When can I drop off the keys?",
};
const TO_MAYA = {
  accountId: "default",
  to: ["maya@example.com"],
  subject: "Plan of the flat",
  bodyHtml: "<p>Here it is.</p>",
  bodyText: "Here it is.",
};

let google: Awaited<ReturnType<typeof startGoogle>>;
let install: ReturnType<typeof installApp>;
let app: ElectronApplication;

const row = (page: Page) => page.locator(".inbox-row", { hasText: "Maya Ortiz" });

/** Starts the app again and waits until it has had its chance to send something. */
async function reopen(look?: "new" | "classic"): Promise<Page> {
  google.answer();
  google.asked.length = 0;
  app = await install.start(look);
  const page = await app.firstWindow();
  await expect.poll(() => google.asked.some((url) => url.includes("/history"))).toBe(true);
  return page;
}

async function writeReply(page: Page, text: string): Promise<void> {
  await row(page).click();
  await page.keyboard.press("r");
  await page.locator(".inbox-writing .ProseMirror").click();
  await page.keyboard.type(text);
}

/** Answers the window that asks which files to attach. */
async function chooseFiles({ attachments }: ReturnType<typeof attachPlan>): Promise<void> {
  await app.evaluate(
    ({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
    },
    attachments.map((file) => file.path),
  );
}

/** A file that is gone by the time the email goes out. */
function attachPlan() {
  const file = path.join(install.folder, "plan.txt");
  writeFileSync(file, "Two rooms and a balcony");
  return {
    attachments: [{ filename: "plan.txt", mimeType: "text/plain", path: file }],
    remove: () => rmSync(file),
  };
}
const PLAN = Buffer.from("Two rooms and a balcony").toString("base64");

test.beforeEach(async ({}, testInfo) => {
  google = await startGoogle(KEYS);
  install = installApp(testInfo, google.port);
  app = await install.start();
  await expect(row(await app.firstWindow())).toBeVisible({ timeout: 20_000 });
});

test.afterEach(async () => {
  await closeApp(app);
  google.stop();
});

test("a reply goes out when the app is quit right after sending it", async () => {
  const page = await app.firstWindow();
  await writeReply(page, "Tomorrow at nine works.");
  await page.getByTestId("inline-compose-send").click();
  await expect(page.locator(".exo-toast")).toContainText("Sent");
  expect(google.sent).toHaveLength(0);

  await closeApp(app);
  expect(google.sent).toHaveLength(1);
  expect(google.sent[0]).toContain("Tomorrow at nine works.");

  await reopen();
  expect(google.sent).toHaveLength(1);
});

test("an archived email stays archived when the app is quit right after", async () => {
  const page = await app.firstWindow();
  await row(page).click();
  google.asked.length = 0;
  await page.keyboard.press("e");
  await expect(row(page)).toHaveCount(0);
  const archived = () => google.asked.filter((url) => /modify/i.test(url));
  expect(archived()).toHaveLength(0);

  await closeApp(app);
  expect(archived()).toHaveLength(1);
  await expect(row(await reopen())).toHaveCount(0);
});

test("what was being written is there again after quitting", async () => {
  let page = await app.firstWindow();
  await writeReply(page, "Tomorrow at nine, or");
  await closeApp(app);

  page = await reopen();
  await row(page).click();
  await expect(page.getByTestId("inline-compose")).toContainText("Tomorrow at nine, or");
  await page.keyboard.press("c");
  await page.getByTestId("address-input-to").locator("input").fill("theo@example.com");
  await page.keyboard.press("Enter");
  await page.getByLabel("Subject").fill("Dinner on");
  await closeApp(app);

  page = await reopen();
  await page.locator(".inbox-row", { hasText: "Dinner on" }).click();
  await expect(page.getByLabel("Subject")).toHaveValue("Dinner on");
});

test("a reply that is taken back stays, with its file", async () => {
  let page = await app.firstWindow();
  const reply = page.getByTestId("inline-compose");
  await chooseFiles(attachPlan());
  await writeReply(page, "Here is the plan.");
  await page.getByRole("button", { name: "Attach" }).click();
  await expect(reply).toContainText("plan.txt");
  await page.getByTestId("inline-compose-send").click();
  await page.locator(".exo-toast").getByRole("button", { name: "Undo" }).click();
  await expect(reply).toContainText("Here is the plan.");
  await expect(reply).toContainText("plan.txt");

  // Somewhere else for a moment
  await expect(reply.locator(".ProseMirror")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("c");
  await expect(page.getByLabel("Subject")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reply).toContainText("Here is the plan.");
  await expect(reply).toContainText("plan.txt");
  await closeApp(app);

  page = await reopen();
  await row(page).click();
  await expect(page.getByTestId("inline-compose")).toContainText("plan.txt");
  await page.getByTestId("inline-compose-send").click();
  await expect.poll(() => google.sent.length, { timeout: 10_000 }).toBe(1);
  expect(google.sent[0]).toContain("Here is the plan.");
  expect(google.sent[0]).toContain(PLAN);
});

test("a reply isn't a draft any more once it is sent", async () => {
  let page = await app.firstWindow();
  await writeReply(page, "Tomorrow at nine works.");
  await closeApp(app);

  page = await reopen();
  await row(page).click();
  await expect(page.getByTestId("inline-compose")).toContainText("Tomorrow at nine works.");
  await page.getByTestId("inline-compose-send").click();
  await expect.poll(() => google.sent.length, { timeout: 10_000 }).toBe(1);
  await closeApp(app);

  page = await reopen();
  await row(page).click();
  await expect(page.locator(".inbox-page h1")).toBeVisible();
  await expect(page.getByTestId("inline-compose")).toHaveCount(0);
});

test("a forward goes out with the files of the email, or waits for them", async () => {
  google.receive({
    id: "plan1",
    from: "Theo Park <theo@example.com>",
    subject: "The flat",
    text: "Can you print this?",
    file: { name: "plan.txt", text: "Two rooms and a balcony" },
  });
  await closeApp(app);
  let page = await reopen();
  google.hangUp("/attachments/");
  await page.locator(".inbox-row", { hasText: "Theo Park" }).click();
  await page.keyboard.press("f");
  await page.getByTestId("address-input-to").locator("input").fill("maya@example.com");
  await page.keyboard.press("Enter");
  await page.locator(".inbox-writing .ProseMirror").click();
  await page.keyboard.type("For the kitchen.");
  await expect(page.getByTestId("inline-compose")).toContainText("plan.txt");
  await expect(page.getByRole("alert")).toContainText("Couldn’t load the files");
  await expect(page.getByTestId("inline-compose-send")).toBeDisabled();

  google.answer();
  await expect(page.getByTestId("inline-compose-send")).toBeEnabled({ timeout: 15_000 });
  await closeApp(app);

  page = await reopen();
  await page.locator(".inbox-row", { hasText: "Theo Park" }).click();
  await expect(page.getByTestId("inline-compose")).toContainText("For the kitchen.");
  await page.getByTestId("inline-compose-send").click();
  await expect.poll(() => google.sent.length, { timeout: 10_000 }).toBe(1);
  expect(google.sent[0]).toContain("For the kitchen.");
  expect(google.sent[0]).toContain(PLAN);
});

test("Classic keeps what was being written too", async () => {
  const openEmail = async (): Promise<Page> => {
    await closeApp(app);
    const page = await reopen("classic");
    // Where mail is until the AI has read it
    await page.getByText("Uncategorized").click();
    await page.getByText("Maya Ortiz").first().click();
    await page.keyboard.press("Enter");
    return page;
  };

  let page = await openEmail();
  await page.locator("button[title='Reply All']").first().click();
  await page.locator("[data-testid='inline-compose'] .ProseMirror").click();
  await page.keyboard.type("Tomorrow at nine, or");
  await expect(page.getByTestId("inline-compose")).toContainText("Tomorrow at nine, or");

  page = await openEmail();
  await expect(page.getByTestId("inline-compose")).toContainText("Tomorrow at nine, or");
  await chooseFiles(attachPlan());
  await page.getByRole("button", { name: "Attach file" }).click();
  await expect(page.getByTestId("inline-compose")).toContainText("plan.txt");
  await page.getByTestId("inline-compose-send").click();
  await page.locator(".exo-toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("inline-compose")).toContainText("plan.txt");

  page = await openEmail();
  await expect(page.getByTestId("inline-compose")).toContainText("Tomorrow at nine, or");
  await expect(page.getByTestId("inline-compose")).toContainText("plan.txt");
});

test("an email that couldn't go out is sent later, once and with its file", async () => {
  let page = await app.firstWindow();
  const plan = attachPlan();
  google.hangUp();
  await page.evaluate((email) => window.api.compose.send(email), {
    ...TO_MAYA,
    attachments: plan.attachments,
  });
  await expect(page.getByText("Offline, 1 waiting")).toBeVisible();
  await closeApp(app);
  plan.remove();

  page = await reopen();
  await expect.poll(() => google.sent.length).toBe(1);
  expect(google.sent[0]).toContain(PLAN);
  await expect(page.getByText(/waiting|Sending/)).toHaveCount(0);
});

test("an email that Google got isn't sent again when the connection broke off", async () => {
  let page = await app.firstWindow();
  google.hangUpWhileConfirming();
  await page.evaluate((email) => window.api.compose.send(email), TO_MAYA);
  await expect(page.getByText("Offline, 1 waiting")).toBeVisible();

  // An hour later the connection is back, but breaks off while the app checks
  await app.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 3_600_000;
  });
  google.hangUp("in%3Asent");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => google.asked.some((url) => url.includes("in%3Asent"))).toBe(true);
  await closeApp(app);
  expect(google.sent).toHaveLength(1);

  page = await reopen();
  await expect.poll(() => google.asked.some((url) => url.includes("in%3Asent"))).toBe(true);
  await expect(page.getByText(/waiting|Sending/)).toHaveCount(0);
  expect(google.sent).toHaveLength(1);
});

test("an email waits while its account is signed out", async () => {
  const page = await app.firstWindow();
  google.endSignIn();
  await page.evaluate((email) => window.api.compose.send(email), TO_MAYA);
  await page.evaluate(() => window.api.sync.now("default"));
  await expect(page.getByText("is signed out")).toBeVisible();
  await expect(page.getByText("1 waiting")).toBeVisible();

  // The test signs in instead of the browser
  google.answer();
  await app.evaluate(({ shell }) => {
    shell.openExternal = async () => {};
  });
  await page.getByRole("button", { name: "Sign in" }).click();
  const signIn = () =>
    fetch("http://localhost:3847/oauth2callback?code=1").then(
      ({ ok }) => ok,
      () => false,
    );
  await expect.poll(signIn).toBe(true);
  await expect.poll(() => google.sent.length).toBe(1);
  await expect(page.getByText(/waiting|Sending|signed out/)).toHaveCount(0);
});

test("an email goes out when the network is back later than the computer", async () => {
  const page = await app.firstWindow();
  await app.evaluate(({ net, powerMonitor }) => {
    // Its half minutes are half seconds here
    const { setInterval } = globalThis;
    globalThis.setInterval = ((run: () => void, ms: number) =>
      setInterval(run, ms / 60)) as typeof globalThis.setInterval;
    let looks = 0;
    net.isOnline = () => ++looks > 2;
    powerMonitor.emit("resume");
  });
  await expect(page.getByText("Offline")).toBeVisible();
  await page.evaluate((email) => window.api.compose.send(email), TO_MAYA);
  // The window can't tell that it is back, as if it was closed
  await expect.poll(() => google.sent.length).toBe(1);
  await expect(page.getByText(/Offline|waiting|Sending/)).toHaveCount(0);
});

test("an email for later goes out at the next start if the app was closed", async () => {
  const page = await app.firstWindow();
  const plan = attachPlan();
  const scheduledAt = Date.now() + 1500;
  await page.evaluate((email) => window.api.scheduledSend.create(email), {
    ...TO_MAYA,
    attachments: plan.attachments,
    scheduledAt,
  });
  await expect(page.getByText("1 scheduled")).toBeVisible();
  await closeApp(app);
  plan.remove();
  expect(google.sent).toHaveLength(0);
  await expect.poll(() => Date.now()).toBeGreaterThan(scheduledAt);

  await reopen();
  await expect.poll(() => google.sent.length).toBe(1);
  expect(google.sent[0]).toContain(PLAN);
});
