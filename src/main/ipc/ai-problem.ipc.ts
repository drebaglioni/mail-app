import { app, BrowserWindow, ipcMain } from "electron";
import type { IpcResponse } from "../../shared/types";
import { getAiProblem, onAiProblemChange, setAiProblem } from "../services/ai-problem";
import { findCodexProblem, testCodexConnection } from "../services/codex-service";
import { networkMonitor } from "../services/network-monitor";
import { getConfig } from "./settings.ipc";

const TICK_MS = 10_000;

/**
 * Finds out when AI works again, so that what waits for it goes on without the user.
 * It takes a request to know, and one that is refused doesn't count towards the plan.
 */
function watchForRecovery(): void {
  let isAsking = false;
  let askedAt = 0;

  const ask = async (pauseMs: number): Promise<void> => {
    if (isAsking || !networkMonitor.isOnline || Date.now() - askedAt < pauseMs) return;
    isAsking = true;
    const { codex } = getConfig();
    // Whatever comes of it is noted where the request is made
    await testCodexConnection({ cliPath: codex?.cliPath, model: codex?.model }).catch(() => {});
    isAsking = false;
    askedAt = Date.now();
  };

  // Compares times instead of setting one long timer, which would stand still while
  // the computer sleeps
  setInterval(() => {
    const problem = getAiProblem();
    if (!problem) return;
    // Someone who uses Claude can still try ChatGPT, and then nothing waits for it
    if (getConfig().aiProvider === "anthropic") setAiProblem(null);
    else if (Date.now() >= problem.retryAt) void ask(60_000);
  }, TICK_MS);

  // The user may be back from signing in or from getting a bigger plan
  app.on("browser-window-focus", () => {
    if (getAiProblem()) void ask(TICK_MS);
  });
}

export function registerAiProblemIpc(): void {
  const isPretending = process.env.EXO_TEST_MODE === "true" || process.env.EXO_DEMO_MODE === "true";

  // What keeps AI from working, if anything
  ipcMain.handle("settings:ai-problem", async (): Promise<IpcResponse<string | null>> => {
    if (isPretending) return { success: true, data: null };
    try {
      const { aiProvider, anthropicApiKey, codex } = getConfig();
      if (aiProvider === "anthropic") {
        const hasKey = Boolean(process.env.ANTHROPIC_API_KEY || anthropicApiKey);
        return { success: true, data: hasKey ? null : "No Claude API key is saved." };
      }
      if (!getAiProblem()) {
        const setupProblem = await findCodexProblem(codex?.cliPath);
        if (setupProblem) setAiProblem(setupProblem);
      }
      return { success: true, data: getAiProblem()?.message ?? null };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  });

  if (isPretending) return;
  onAiProblemChange(() => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send("settings:ai-problem-changed");
    }
  });
  watchForRecovery();
}
