import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { app } from "electron";
import { z } from "zod";
import type { AgentApp, AgentSetup } from "../../shared/agent-tools";
import { getConfig } from "../ipc/settings.ipc";
import { agentSocketPath } from "./agent-access";
import { createLogger } from "./logger";

const log = createLogger("agent-connections");
const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));

const EntrySchema = z.object({ command: z.string(), args: z.array(z.string()) });
const CodexEntrySchema = z.object({ transport: z.unknown() });
const ClaudeSettingsSchema = z.looseObject({
  mcpServers: z.record(z.string(), z.unknown()).default({}),
});

/** How an agent starts agent-bridge: with Exo's own program, which can run as plain Node. */
export function agentSetup(): AgentSetup {
  return {
    command: process.execPath,
    args: [join(here, "..", "worker", "agent-bridge.cjs"), agentSocketPath()],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  };
}

/** Whether an agent's settings name this copy of Exo, and not one that is gone. */
function isThisExo(entry: unknown): boolean {
  const { success, data } = EntrySchema.safeParse(entry);
  const { command, args } = agentSetup();
  return success && data.command === command && data.args.join("\n") === args.join("\n");
}

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

/** Null if the program isn't on this computer. */
async function runIfThere(program: string, args: string[]): Promise<string | null> {
  try {
    return (await run(program, args, { timeout: 15_000 })).stdout;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

interface Connection {
  isConnected: () => Promise<boolean>;
  /** False if the agent isn't on this computer. */
  connect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
}

const runCodex = (...args: string[]) =>
  runIfThere(getConfig().codex?.cliPath || "codex", ["mcp", ...args]);

/** ChatGPT and Codex share their settings, which Codex can change. */
const chatgpt: Connection = {
  isConnected: async () => {
    const entry = await runCodex("get", "exo", "--json");
    return entry !== null && isThisExo(CodexEntrySchema.parse(JSON.parse(entry)).transport);
  },
  connect: async () => {
    const { command, args, env } = agentSetup();
    const variables = Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]);
    return (await runCodex("add", "exo", ...variables, "--", command, ...args)) !== null;
  },
  disconnect: async () => {
    await runCodex("remove", "exo");
  },
};

const claudeAppSettings = () =>
  join(app.getPath("appData"), "Claude", "claude_desktop_config.json");
const claudeCodeSettings = () => join(homedir(), ".claude.json");
const runClaudeCode = (...args: string[]) => runIfThere("claude", ["mcp", ...args]);

async function readClaudeSettings(path: string) {
  // Without a file, everything is as it came
  const text = await readFile(path, "utf8").catch((error) => {
    if (isMissing(error)) return "{}";
    throw error;
  });
  return ClaudeSettingsSchema.parse(JSON.parse(text));
}

async function changeClaudeApp(setup: AgentSetup | undefined): Promise<boolean> {
  const path = claudeAppSettings();
  if (!existsSync(dirname(path))) return false;
  const settings = await readClaudeSettings(path);
  const { exo: _, ...others } = settings.mcpServers;
  const mcpServers = setup ? { ...others, exo: setup } : others;
  await writeFile(path, `${JSON.stringify({ ...settings, mcpServers }, null, 2)}\n`);
  return true;
}

async function changeClaudeCode(setup: AgentSetup | undefined): Promise<boolean> {
  // Fails if there is nothing to remove, and adding fails if there is
  await runClaudeCode("remove", "--scope", "user", "exo").catch(() => null);
  if (!setup) return true;
  const entry = JSON.stringify(setup);
  return (await runClaudeCode("add-json", "--scope", "user", "exo", entry)) !== null;
}

/** The Claude app and Claude Code each have settings of their own. */
const claude: Connection = {
  isConnected: async () => {
    const paths = [claudeAppSettings(), claudeCodeSettings()];
    const files = await Promise.all(paths.map(readClaudeSettings));
    return files.some(({ mcpServers }) => isThisExo(mcpServers.exo));
  },
  connect: async () => {
    const setup = agentSetup();
    const isThere = [await changeClaudeApp(setup), await changeClaudeCode(setup)];
    return isThere.includes(true);
  },
  disconnect: async () => {
    await changeClaudeApp(undefined);
    await changeClaudeCode(undefined);
  },
};

const CONNECTIONS: Record<AgentApp, Connection & { program: string }> = {
  chatgpt: { ...chatgpt, program: "Codex" },
  claude: { ...claude, program: "Claude" },
};

/** Instead of what a program or a broken settings file has to say. */
const failFor = (agent: AgentApp) => (error: unknown) => {
  // Only its name, because the message can quote the settings, and so a password
  log.error({ agent, error: error instanceof Error && error.name }, "Couldn't change settings");
  throw new Error(`Couldn’t change ${CONNECTIONS[agent].program}’s settings.`);
};

export async function isAgentConnected(agent: AgentApp): Promise<boolean> {
  try {
    return await CONNECTIONS[agent].isConnected();
  } catch (error) {
    // Codex also fails if it doesn't know Exo
    log.info({ agent, error: error instanceof Error && error.name }, "No connection found");
    return false;
  }
}

export async function connectAgent(agent: AgentApp): Promise<void> {
  // Its settings would name a place that Exo is about to leave
  if (process.platform === "darwin" && app.isPackaged && !app.isInApplicationsFolder()) {
    throw new Error("Move Exo to your Applications folder first.");
  }
  const { connect, program } = CONNECTIONS[agent];
  const isThere = await connect().catch(failFor(agent));
  if (!isThere) throw new Error(`${program} isn’t on this computer.`);
}

export async function disconnectAgent(agent: AgentApp): Promise<void> {
  await CONNECTIONS[agent].disconnect().catch(failFor(agent));
}
