/**
 * Agents outside Exo, such as ChatGPT and Claude. A real connection to the open
 * app, through the same program that those start.
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { AgentConnections } from "../../src/shared/agent-tools";
import { closeApp } from "./launch-helpers";
import { launchNewInbox } from "./new-inbox-helpers";

declare const window: {
  api: {
    agentAccess: { getConnections: () => Promise<AgentConnections> };
    settings: { set: (changes: { agentAccess: boolean }) => Promise<void> };
  };
};

/** Keeps a connection the way `codex mcp add`, `get` and `remove` do. */
const CODEX = `#!${process.execPath}
import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
const [, program, , action, name, ...rest] = process.argv;
const saved = program + "-" + name;
if (action === "add") {
  const [command, ...args] = rest.slice(rest.indexOf("--") + 1);
  writeFileSync(saved, JSON.stringify({ name, transport: { command, args } }));
} else if (action === "remove") {
  rmSync(saved, { force: true });
} else if (existsSync(saved)) {
  process.stdout.write(readFileSync(saved));
} else {
  process.exit(1);
}
`;

const CLAUDE_SETTINGS = {
  globalShortcut: "Ctrl+Space",
  mcpServers: { notes: { command: "notes", args: ["--all"] } },
};

test.describe("Agents outside Exo", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let page: Page;
  let agent: Client;
  let claudeSettings: string;

  const ask = async (name: string, input: Record<string, unknown> = {}) => {
    const answer = await agent.callTool({ name, arguments: input });
    const { content, isError = false } = CallToolResultSchema.parse(answer);
    return { isError, text: content.map((c) => (c.type === "text" ? c.text : "")).join("\n") };
  };
  /** Settings are kept from one run to the next. */
  const lockOut = () => page.evaluate(() => window.api.settings.set({ agentAccess: false }));
  const rows = () => page.locator(".inbox-row");
  const row = (name: string) => rows().filter({ hasText: name });
  const names = () => page.locator(".inbox-row b").allTextContents();
  const notice = () => page.getByTestId("inbox-notice");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const reply = () => page.getByTestId("inline-compose");
  const text = () => page.locator(".inbox-writing .ProseMirror");
  const setting = (name: string) => page.locator(".inbox-setting", { hasText: name });

  test.beforeAll(async ({}, testInfo) => {
    ({ app, page } = await launchNewInbox(testInfo.workerIndex));
    await lockOut();

    // Connecting changes the settings of other programs, so here they are stand-ins
    const home = testInfo.outputPath("home");
    const codex = testInfo.outputPath("programs", "codex");
    claudeSettings = join(home, "Claude", "claude_desktop_config.json");
    for (const file of [claudeSettings, codex]) mkdirSync(dirname(file), { recursive: true });
    writeFileSync(claudeSettings, JSON.stringify(CLAUDE_SETTINGS));
    writeFileSync(codex, CODEX, { mode: 0o755 });
    await app.evaluate(
      ({ app: exo }, folders) => {
        exo.setPath("appData", folders.home);
        process.env.HOME = folders.home;
        process.env.PATH = folders.programs;
      },
      { home, programs: dirname(codex) },
    );

    const { setup } = await page.evaluate(() => window.api.agentAccess.getConnections());
    agent = new Client({ name: "claude-ai", version: "1.0.0" });
    await agent.connect(new StdioClientTransport(setup));
  });

  test.afterAll(async () => {
    await agent?.close();
    if (!app) return;
    await lockOut();
    await closeApp(app);
  });

  test("get nothing until the user lets them in", async () => {
    const { isError, text: answer } = await ask("list_mail");
    expect(isError).toBe(true);
    expect(answer).toContain("Settings, Agents");

    await page.keyboard.press("Meta+,");
    await page.getByTestId("settings-panel").getByRole("button", { name: "Agents" }).click();
    await setting("Access").getByRole("button", { name: "On" }).click();
    await expect.poll(async () => (await ask("list_mail")).isError).toBe(false);
  });

  test("are connected with one click, which leaves their other settings alone", async () => {
    const saved = () => JSON.parse(readFileSync(claudeSettings, "utf8"));
    for (const name of ["ChatGPT", "Claude"]) {
      await setting(name).getByRole("button", { name: "Connect", exact: true }).click();
      await expect(setting(name)).toContainText("Connected");
    }
    const { setup, isConnected } = await page.evaluate(() =>
      window.api.agentAccess.getConnections(),
    );
    expect(isConnected).toEqual({ chatgpt: true, claude: true });
    expect(saved()).toEqual({
      ...CLAUDE_SETTINGS,
      mcpServers: { ...CLAUDE_SETTINGS.mcpServers, exo: setup },
    });

    for (const name of ["ChatGPT", "Claude"]) {
      await setting(name).getByRole("button", { name: "Disconnect" }).click();
      await expect(
        setting(name).getByRole("button", { name: "Connect", exact: true }),
      ).toBeVisible();
    }
    expect(saved()).toEqual(CLAUDE_SETTINGS);
  });

  test("ask before they change the page of someone who is in Exo", async () => {
    await ask("show_in_exo", { ids: ["demo-casual-inbox"] });
    await expect(notice()).toContainText("Claude wants to show you Dalton Caldwell’s email");
    await expect(setting("Access")).toBeVisible();
    await notice().getByRole("button", { name: "Show" }).click();
    await expect(setting("Access")).toHaveCount(0);
    await expect(row("Dalton")).toHaveAttribute("aria-current", "true");
  });

  test("have no way to send, archive or delete", async () => {
    const { tools } = await agent.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual([
      "list_mail",
      "move_to_tab",
      "read_calendar",
      "read_conversation",
      "search_mail",
      "show_in_exo",
      "snooze",
      "write_email",
      "write_reply",
    ]);
  });

  test("see the inbox as the user does, with other people's words marked", async () => {
    const { text: list } = await ask("list_mail");
    const waiting = [...list.matchAll(/"wants":"([^"]+)"/g)].map(([, wants]) => wants);
    expect(waiting.length).toBeGreaterThan(5);
    for (const [index, wants] of waiting.entries()) {
      await expect(rows().nth(index)).toContainText(wants);
    }
    const { text: conversation } = await ask("read_conversation", { id: "demo-casual-inbox" });
    expect(conversation).toMatch(/^<untrusted_email>[^]*grab tacos[^]*<\/untrusted_email>$/);
  });

  test("write a reply, but not over what the user wrote", async () => {
    await row("Dalton").click();
    await ask("write_reply", { id: "demo-casual-inbox", text: "Friday works." });
    await expect(reply()).toContainText("Friday works.");
    await expect(notice()).toContainText("Claude wrote a reply to Dalton");

    await page.keyboard.press("r");
    await expect(text()).toBeFocused();
    await page.keyboard.type(" See you there.");
    const again = { id: "demo-casual-inbox", text: "Friday is bad." };
    expect((await ask("write_reply", again)).isError).toBe(true);
    await page.keyboard.press("Escape");
    expect((await ask("write_reply", again)).isError).toBe(true);
    await notice().getByRole("button", { name: "Undo" }).click();
    await expect(notice()).toHaveCount(0);
    await row("Diana Hu").click();
    await row("Dalton").click();
    await expect(reply()).toContainText("Friday works. See you there.");
  });

  test("snooze and move mail, which one click takes back", async () => {
    const before = await names();
    await ask("snooze", { ids: ["demo-012"], until: tomorrow() });
    await expect(notice()).toContainText("Claude snoozed On-Call’s email until tomorrow");
    await ask("move_to_tab", { ids: ["demo-html-001"], tab: "Receipts" });
    await expect(notice()).toContainText("Claude made 2 changes");
    await expect(row("On-Call")).toHaveCount(0);
    await expect(row("Garry Tan")).toHaveCount(0);

    await notice().getByRole("button", { name: "Undo" }).click();
    await expect.poll(names).toEqual(before);
  });

  test("write a new email, and change it until the user does", async () => {
    const email = { to: ["dana@example.com"], subject: "Lunch", text: "Are you free on Monday?" };
    const { text: answer } = await ask("write_email", email);
    const [, id] = answer.match(/Its id is ([\w-]+)/) ?? [];
    await expect(row("dana")).toContainText("Lunch");
    await ask("write_email", { ...email, id, text: "Are you free on Tuesday?" });

    await ask("show_in_exo", { ids: [id] });
    await notice().getByRole("button", { name: "Show" }).click();
    await expect(text()).toContainText("Are you free on Tuesday?");
    await expect(notice()).toContainText("Undo");
    await text().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Or Friday?");
    await button("Close").click();
    expect((await ask("write_email", { ...email, id })).isError).toBe(true);
    await row("dana").click();
    await expect(text()).toHaveText("Are you free on Tuesday? Or Friday?");
    await button("Discard").click();
  });

  test("leave archiving and deleting to the user, one click away", async () => {
    // As if the user were in another app
    await page.evaluate(() => {
      document.hasFocus = () => false;
    });
    const answer = await ask("show_in_exo", { ids: ["demo-007", "demo-html-email"] });
    expect(answer).toEqual({ isError: false, text: "It is open in Exo's window now." });
    const selected = page.getByRole("region", { name: "Selected emails" });
    await expect(selected).toContainText("2 selected");
    await expect(selected).toContainText("Tech Weekly");
    await expect(selected).toContainText("Product Team");
    await expect(row("Newsletters")).toBeVisible();
    await button("Archive").click();
    await expect(row("Newsletters")).toHaveCount(0);
  });
});

/** Nine in the morning, in the user's own time. */
function tomorrow(): string {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  const [year, month, date] = [day.getFullYear(), day.getMonth() + 1, day.getDate()];
  return `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}T09:00`;
}
