/**
 * Unit tests for codex-service.
 *
 * Strategy: put a stand-in `codex` script on PATH that records how it was
 * invoked, so the real spawn path (arguments, environment, working directory)
 * is exercised without the real CLI.
 */
import { test, expect } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { delimiter, join } from "path";
import { z } from "zod";
import { getAiProblem } from "../../src/main/services/ai-problem";
import { runCodexExec, toAiProblem } from "../../src/main/services/codex-service";

const InvocationSchema = z.object({
  args: z.array(z.string()),
  cwd: z.string(),
  cwdEntries: z.array(z.string()),
  execServerUrl: z.string().optional(),
  prompt: z.string(),
});

let binDir: string;
let originalPath: string | undefined;

type Mood = {
  /** Why it refuses, in ChatGPT's words. */
  refusal?: string;
  /** Refuses only runs that pass --model. */
  onlyWithModel?: boolean;
  /** Says it and then keeps waiting instead of ending. */
  keepsWaiting?: boolean;
};

function installFakeCodex(
  versionOutput: string,
  { refusal, onlyWithModel = false, keepsWaiting = false }: Mood = {},
): void {
  const script = `#!${process.execPath}
const fs = require("fs");
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log(${JSON.stringify(versionOutput)});
  process.exit(0);
}
if (args[0] === "login") {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(join(binDir, "invocations.jsonl"))}, JSON.stringify({
  args,
  cwd: process.cwd(),
  cwdEntries: fs.readdirSync("."),
  execServerUrl: process.env.CODEX_EXEC_SERVER_URL,
  prompt: fs.readFileSync(0, "utf8"),
}) + "\\n");
// 0.180.0 always writes this, also when all goes well
console.error("WARNING: This thread is configured to ask a human for approval.");
const refusal = ${JSON.stringify(refusal)};
if (refusal && (!${onlyWithModel} || args.includes("--model"))) {
  console.log(JSON.stringify({ type: "error", message: refusal }));
  if (${keepsWaiting}) setInterval(() => {}, 1000);
  else {
    console.log(JSON.stringify({ type: "turn.failed", error: { message: refusal } }));
    process.exit(1);
  }
} else {
  console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "READY" } }));
}
`;
  writeFileSync(join(binDir, "codex"), script, { mode: 0o755 });
}

function readInvocations(): z.infer<typeof InvocationSchema>[] {
  const file = join(binDir, "invocations.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => InvocationSchema.parse(JSON.parse(line)));
}

function disabledFeatures(args: string[]): string[] {
  return args.filter((_, i) => args[i - 1] === "--disable");
}

test.describe("runCodexExec", () => {
  test.beforeEach(() => {
    binDir = mkdtempSync(join(tmpdir(), "fake-codex-"));
    originalPath = process.env.PATH;
    process.env.PATH = `${binDir}${delimiter}${originalPath ?? ""}`;
  });

  test.afterEach(() => {
    process.env.PATH = originalPath;
    rmSync(binDir, { recursive: true, force: true });
  });

  test("runs without command, file or MCP access, and leaves web search on", async () => {
    installFakeCodex("codex-cli 0.180.0");

    const result = await runCodexExec("email text", { model: "gpt-5.5" });

    expect(result.text).toBe("READY");
    const invocations = readInvocations();
    expect(invocations).toHaveLength(1);
    const [{ args, cwd, cwdEntries, execServerUrl, prompt }] = invocations;
    // Exact list: also proves nothing here turns web search off.
    expect(disabledFeatures(args)).toEqual(["shell_tool", "view_image", "apps", "plugins"]);
    expect(args.join(" ")).not.toContain("web");
    expect(args).toContain("--ignore-user-config");
    expect(args.join(" ")).toContain("--sandbox read-only");
    expect(args.join(" ")).toContain("--model gpt-5.5");
    expect(execServerUrl).toBe("none");
    // Email text must travel on stdin, never as an argument.
    expect(args.at(-1)).toBe("-");
    expect(prompt).toBe("email text");

    expect(cwd).not.toBe(process.cwd());
    expect(cwdEntries).toEqual([]);
    expect(existsSync(cwd)).toBe(false);
  });

  test("keeps the restrictions when retrying without an unsupported model", async () => {
    installFakeCodex("codex-cli 0.180.0", {
      refusal: `{"detail":"The 'not-a-model' model is not supported when using Codex with a ChatGPT account."}`,
      onlyWithModel: true,
    });

    await runCodexExec("email text", { model: "not-a-model" });

    const [first, retry] = readInvocations();
    expect(retry.args).toEqual(
      first.args.filter((arg) => arg !== "--model" && arg !== "not-a-model"),
    );
    expect(retry.execServerUrl).toBe("none");
  });

  for (const versionOutput of [
    "codex-cli 0.159.3",
    "codex-cli 0.160.0-alpha.1",
    "something else",
  ]) {
    test(`refuses to send the prompt to "${versionOutput}"`, async () => {
      installFakeCodex(versionOutput);

      await expect(runCodexExec("email text")).rejects.toThrow("Codex is out of date");
      expect(readInvocations()).toEqual([]);
    });
  }

  test("remembers that the plan's limit is reached until an answer comes", async () => {
    installFakeCodex("codex-cli 0.180.0", { refusal: `${HIT_LIMIT} or try again later.` });
    await expect(runCodexExec("email text")).rejects.toThrow("reached your ChatGPT plan’s limit");
    expect(getAiProblem()?.message).toContain("reached your ChatGPT plan’s limit");

    installFakeCodex("codex-cli 0.180.0");
    await runCodexExec("email text");
    expect(getAiProblem()).toBeNull();
  });

  test("gives up on a Codex that waits for a connection", async () => {
    installFakeCodex("codex-cli 0.180.0", {
      refusal:
        "Reconnecting... waiting for network (Connection failed: error sending request for url)",
      keepsWaiting: true,
    });
    await expect(runCodexExec("email text", { timeoutMs: 1_000 })).rejects.toThrow(
      "ChatGPT isn’t answering",
    );
  });
});

const HIT_LIMIT =
  "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits";

test.describe("toAiProblem", () => {
  const now = new Date(2026, 11, 27, 15, 30);
  const clock = (date: Date) =>
    date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  // What Codex 0.160.0 and 0.180.0 print
  test("tells when the plan's limit resets, and asks again then", () => {
    const today = new Date(2026, 11, 27, 17, 27);
    expect(toAiProblem(`${HIT_LIMIT} or try again at 5:27 PM.`, now)).toEqual({
      message: `You’ve reached your ChatGPT plan’s limit. It resets at ${clock(today)}.`,
      retryAt: today.getTime() + 60_000,
    });

    const thursday = new Date(2026, 11, 31, 15, 27);
    const later = toAiProblem(`${HIT_LIMIT} or try again at Dec 31st, 2026 3:27 PM.`, now);
    expect(later?.message).toContain("31");
    expect(later?.message).toContain(clock(thursday));
    expect(later?.retryAt).toBe(thursday.getTime() + 60_000);

    // Without a time, or when the clocks of the two disagree
    const minutes = (date?: number) => ((date ?? 0) - now.getTime()) / 60_000;
    expect(minutes(toAiProblem(`${HIT_LIMIT} or try again later.`, now)?.retryAt)).toBe(15);
    expect(minutes(toAiProblem(`${HIT_LIMIT} or try again at 3:29 PM.`, now)?.retryAt)).toBe(1);
  });

  for (const [reason, message] of [
    [
      "Your workspace is out of credits. Ask your workspace owner to add more.",
      "reached your ChatGPT plan’s limit",
    ],
    [
      "To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus.",
      "plan doesn’t include Codex",
    ],
    [
      "Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.",
      "Codex is signed out",
    ],
    [
      "exceeded retry limit, last status: 429 Too Many Requests. Try again later.",
      "ChatGPT isn’t answering",
    ],
    [
      "unexpected status 503 Service Unavailable: overloaded, url: https://chatgpt.com/backend-api/codex/responses",
      "ChatGPT isn’t answering",
    ],
    ["Unknown feature flag: view_image", "too new for Exo"],
  ]) {
    test(`knows what it means: ${reason.slice(0, 50)}`, () => {
      expect(toAiProblem(reason)?.message).toContain(message);
    });
  }

  test("blames nothing on AI when only one request can't be answered", () => {
    expect(
      toAiProblem(
        "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",
      ),
    ).toBeNull();
    expect(toAiProblem("ChatGPT took too long to answer.")).toBeNull();
  });
});
