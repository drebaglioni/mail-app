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
import { runCodexExec } from "../../src/main/services/codex-service";

const InvocationSchema = z.object({
  args: z.array(z.string()),
  cwd: z.string(),
  cwdEntries: z.array(z.string()),
  execServerUrl: z.string().optional(),
  prompt: z.string(),
});

let binDir: string;
let originalPath: string | undefined;

/** `rejectModel` makes runs that pass --model fail the way an unsupported model does. */
function installFakeCodex(versionOutput: string, { rejectModel = false } = {}): void {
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
if (${rejectModel} && args.includes("--model")) {
  console.error("unsupported model");
  process.exit(1);
}
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "READY" } }));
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
    installFakeCodex("codex-cli 0.180.0", { rejectModel: true });

    await runCodexExec("email text", { model: "not-a-model" });

    const [first, retry] = readInvocations();
    expect(retry.args).toEqual(
      first.args.filter((arg) => arg !== "--model" && arg !== "not-a-model"),
    );
    expect(retry.execServerUrl).toBe("none");
  });

  for (const [versionOutput, shown] of [
    ["codex-cli 0.159.3", "0.159.3"],
    ["codex-cli 0.160.0-alpha.1", "0.160.0-alpha.1"],
    ["something else", "(unknown version)"],
  ]) {
    test(`refuses to send the prompt to "${versionOutput}"`, async () => {
      installFakeCodex(versionOutput);

      await expect(runCodexExec("email text")).rejects.toThrow(
        `Codex CLI ${shown} is not supported. Exo needs 0.160.0 or newer`,
      );
      expect(readInvocations()).toEqual([]);
    });
  }
});
