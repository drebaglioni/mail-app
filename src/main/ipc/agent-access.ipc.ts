import { ipcMain } from "electron";
import type { AgentApp, AgentConnections } from "../../shared/agent-tools";
import type { IpcResponse } from "../../shared/types";
import { setAgentAccess } from "../services/agent-access";
import {
  agentSetup,
  connectAgent,
  disconnectAgent,
  isAgentConnected,
} from "../services/agent-connections";
import { getConfig } from "./settings.ipc";

async function getConnections(): Promise<AgentConnections> {
  const [chatgpt, claude] = await Promise.all([
    isAgentConnected("chatgpt"),
    isAgentConnected("claude"),
  ]);
  return { setup: agentSetup(), isConnected: { chatgpt, claude } };
}

/** Says how things are afterwards. */
async function change(
  agent: AgentApp,
  run: (agent: AgentApp) => Promise<void>,
): Promise<IpcResponse<AgentConnections>> {
  try {
    await run(agent);
    return { success: true, data: await getConnections() };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
  }
}

export function registerAgentAccessIpc(): void {
  // Not before the window can answer, or an early request would get lost
  ipcMain.on("agent-access:ready", () => void setAgentAccess(getConfig().agentAccess === true));

  ipcMain.handle("agent-access:get-connections", getConnections);
  ipcMain.handle("agent-access:connect", (_event, agent: AgentApp) => change(agent, connectAgent));
  ipcMain.handle("agent-access:disconnect", (_event, agent: AgentApp) =>
    change(agent, disconnectAgent),
  );
}
