/**
 * What happens to the mail while the ChatGPT plan can't be used, and after. A
 * script stands in for Codex, which is what the app runs to reach the plan.
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { readFileSync, rmSync, writeFileSync } from "fs";
import path from "path";
import { closeApp } from "./launch-helpers";
import { installApp, startGoogle } from "./stand-in-for-google";

/** Refuses with whatever the file `refusal` says, and answers while there is none. */
const CODEX = `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, renameSync } = require("fs");
const file = (name) => require("path").join(__dirname, name);
const say = (event) => console.log(JSON.stringify(event));

function answerTo(prompt, draftFor) {
  if (draftFor && !prompt.includes("TOOL_RESULT")) {
    const input = { accountId: "default", emailId: draftFor };
    return JSON.stringify({ type: "tool_call", tool_name: "generate_draft", arguments: input });
  }
  if (draftFor) return '{"type":"final","content":"Done."}';
  if (prompt.includes("Reason for reply:")) return "Tomorrow at nine works.";
  return JSON.stringify({
    needs_reply: true,
    reason: "Asks for a time",
    priority: "high",
    sender_type: "person",
    wants: "Say when to come",
    ask: null,
    archive_ready: false,
  });
}

const [command] = process.argv.slice(2);
if (command === "--version") console.log("codex-cli 0.180.0");
else if (command === "login") console.log("Logged in using ChatGPT");
else {
  const prompt = readFileSync(0, "utf8");
  const draftFor = prompt.match(/currentEmailId=(.*)/)?.[1];
  appendFileSync(file("requests"), ".");
  if (draftFor && existsSync(file("refusal-at-first-draft"))) {
    renameSync(file("refusal-at-first-draft"), file("refusal"));
  }
  if (existsSync(file("refusal"))) {
    say({ type: "turn.failed", error: { message: readFileSync(file("refusal"), "utf8") } });
    process.exitCode = 1;
  } else {
    say({
      type: "item.completed",
      item: { type: "agent_message", text: answerTo(prompt, draftFor) },
    });
  }
}
`;
const LIMIT =
  "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again later.";

const KEYS = {
  id: "keys1",
  from: "Maya Ortiz <maya@example.com>",
  subject: "Keys for the flat",
  text: "When can I drop off the keys?",
};
const PLAN = {
  id: "plan1",
  from: "Theo Park <theo@example.com>",
  subject: "Plan of the flat",
  text: "When can I come by to measure?",
};

let google: Awaited<ReturnType<typeof startGoogle>>;
let install: ReturnType<typeof installApp>;
let app: ElectronApplication;

const file = (name: string) => path.join(install.folder, name);
const bannerIn = (page: Page) => page.getByRole("status").filter({ hasText: "AI is off" });
const rowIn = (page: Page, sender: string) => page.locator(".inbox-row", { hasText: sender });

async function openApp(): Promise<Page> {
  app = await install.start();
  return app.firstWindow();
}

/** The plan can be used again, and the user comes back to the window. */
async function endLimit(): Promise<void> {
  rmSync(file("refusal"));
  await app.evaluate(({ app, BrowserWindow }) =>
    app.emit("browser-window-focus", {}, BrowserWindow.getAllWindows()[0]),
  );
}

test.beforeEach(async ({}, testInfo) => {
  google = await startGoogle(KEYS);
  install = installApp(testInfo, google.port);
  writeFileSync(file("codex"), CODEX, { mode: 0o755 });
});

test.afterEach(async () => {
  await closeApp(app);
  google.stop();
});

test("says that the plan's limit is reached, and sorts what came in after it", async () => {
  google.receive(PLAN);
  writeFileSync(file("refusal"), LIMIT);
  const page = await openApp();
  await expect(bannerIn(page)).toContainText("You’ve reached your ChatGPT plan’s limit.", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("inbox-clear")).toHaveText("2 emails not sorted yet");

  await bannerIn(page).getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("Not working")).toBeVisible();
  // One for each email, and then no more
  expect(readFileSync(file("requests"), "utf8")).toHaveLength(2);

  await endLimit();
  await expect(page.getByText("Signed in with your plan")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bannerIn(page)).toHaveCount(0);
  for (const sender of ["Maya Ortiz", "Theo Park"]) {
    await expect(rowIn(page, sender)).toContainText("Say when to come", { timeout: 20_000 });
  }
});

test("drafts the reply that ran into the limit once it is over", async () => {
  writeFileSync(file("refusal-at-first-draft"), LIMIT);
  const page = await openApp();
  await expect(rowIn(page, "Maya Ortiz")).toContainText("Say when to come", { timeout: 20_000 });
  await expect(bannerIn(page)).toContainText("You’ve reached your ChatGPT plan’s limit.", {
    timeout: 20_000,
  });

  await endLimit();
  await expect(bannerIn(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator(".inbox-answer")).toContainText("Tomorrow at nine works.", {
    timeout: 20_000,
  });
});
