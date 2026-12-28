import { randomUUID } from "node:crypto";
import { chmod, rm } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { ipcMain, type BrowserWindow } from "electron";
import {
  AgentAnswerSchema,
  AgentRequestSchema,
  type AgentAnswer,
  type AgentRequest,
} from "../../shared/agent-tools";
import { getDataDir } from "../data-dir";
import { bringForward, getMainWindow } from "../window";
import { createLogger } from "./logger";

const log = createLogger("agent-access");

const LIMIT_MS = 30_000;

let server: Server | null = null;

/**
 * Where agent-bridge finds the open app. A file rather than a port, because only
 * programs of the same user can open it and no website can.
 */
export function agentSocketPath(): string {
  const worker = process.env.TEST_WORKER_INDEX;
  return join(getDataDir(), worker ? `agents-${worker}.sock` : "agents.sock");
}

export async function setAgentAccess(isOn: boolean): Promise<void> {
  if (isOn === (server !== null)) return;
  if (!isOn) {
    server?.close();
    server = null;
    return;
  }
  const path = agentSocketPath();
  const opened = createServer({ allowHalfOpen: true }, (socket) => void answer(socket));
  server = opened;
  opened.on("error", (error) => {
    log.error({ err: error }, "Agents can't reach Exo");
    server = null;
  });
  // Stays behind when Exo is closed by force, and then nothing can listen there
  await rm(path, { force: true });
  // Turned off again in the meantime
  if (server !== opened) return;
  opened.listen(path, () => void chmod(path, 0o600));
}

async function answer(socket: Socket): Promise<void> {
  // The agent may be gone before it has its answer
  socket.on("error", (error) => log.warn({ err: error }, "Lost an agent"));
  try {
    const request = AgentRequestSchema.parse(await json(socket));
    socket.end(JSON.stringify(await passOn(request)));
  } catch (error) {
    // Only its name, because the message can quote the request, and so an email
    log.warn({ error: error instanceof Error && error.name }, "Couldn't answer an agent");
    socket.destroy();
  }
}

/**
 * The window does the work, so that agents get what the user sees and what they
 * change shows up at once, with a way to undo it.
 */
async function passOn(request: AgentRequest): Promise<AgentAnswer> {
  const window = getMainWindow();
  if (!window || window.isDestroyed()) {
    return { note: "Exo's window is closed. Ask the user to open it.", isError: true };
  }
  log.info({ tool: request.tool }, "Request from an agent");
  const answer = AgentAnswerSchema.parse(await askWindow(window, request));
  if (request.tool === "show_in_exo" && !answer.isError) bringForward();
  return answer;
}

function askWindow(window: BrowserWindow, request: AgentRequest): Promise<unknown> {
  return new Promise((resolve) => {
    const channel = `agent-access:answer-${randomUUID()}`;
    const timer = setTimeout(() => {
      ipcMain.removeAllListeners(channel);
      resolve({ note: "Exo took too long. Try again.", isError: true });
    }, LIMIT_MS);
    ipcMain.once(channel, (_event, answer: unknown) => {
      clearTimeout(timer);
      resolve(answer);
    });
    window.webContents.send("agent-access:request", channel, request);
  });
}
