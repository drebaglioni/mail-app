/**
 * AI runs on the user's ChatGPT plan and must never spend paid API credits
 * unasked. These run the real spawn path against a stand-in `codex` on PATH.
 */
import { test, expect } from "@playwright/test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { delimiter, join } from "path";
import { createMessage } from "../../src/main/services/llm-router";
import { _setClientForTesting } from "../../src/main/services/llm-service";
import { getCodexAuthStatus } from "../../src/main/services/codex-service";

test.describe.configure({ mode: "serial" });

const savedEnv = { ...process.env };
let dir: string;
let anthropicCalls: number;

function installCodex(status: string, exitCode: number): void {
  const path = join(dir, "codex");
  writeFileSync(
    path,
    `#!/bin/sh
if [ "$1" = login ]; then echo "${status}" >&2; exit ${exitCode}; fi
if [ "$1" = --version ]; then echo "codex-cli 0.180.0"; exit; fi
cat > /dev/null
echo "\${CODEX_API_KEY-unset} \${OPENAI_API_KEY-unset}" > "${join(dir, "ran")}"
echo '{"type":"item.completed","item":{"type":"agent_message","text":"from the plan"}}'
`,
  );
  chmodSync(path, 0o755);
}

const ask = () =>
  createMessage(
    { model: "any", max_tokens: 10, messages: [{ role: "user", content: "hi" }] },
    { caller: "test" },
  );

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "exo-codex-"));
  process.env.PATH = `${dir}${delimiter}${savedEnv.PATH}`;
  process.env.EXO_EVAL_MODE = "true"; // selects Codex without loading Electron settings
  process.env.ANTHROPIC_API_KEY = "sk-ant-paid";
  process.env.CODEX_API_KEY = "sk-paid";
  process.env.OPENAI_API_KEY = "sk-paid";
  anthropicCalls = 0;
  _setClientForTesting({
    messages: {
      create: async () => {
        anthropicCalls++;
        throw new Error("paid API was called");
      },
    },
  });
});

test.afterEach(() => {
  process.env = { ...savedEnv };
  _setClientForTesting(null);
  rmSync(dir, { recursive: true, force: true });
});

test("a plan login answers, and paid keys in the environment are withheld", async () => {
  installCodex("Logged in using ChatGPT", 0);

  const response = await ask();

  expect(response.content).toEqual([{ type: "text", text: "from the plan" }]);
  expect(readFileSync(join(dir, "ran"), "utf8").trim()).toBe("unset unset");
});

for (const [name, status, exitCode] of [
  ["an API-key login", "Logged in using an API key - sk-paid", 0],
  ["an API-key login (newer wording)", "API key configured - sk-paid", 0],
  ["no login", "Not logged in", 1],
] as const) {
  test(`${name} is refused without running Codex or the paid API`, async () => {
    installCodex(status, exitCode);

    expect((await getCodexAuthStatus()).authenticated).toBe(false);
    await expect(ask()).rejects.toThrow(/ChatGPT plan/);
    expect(existsSync(join(dir, "ran"))).toBe(false);
    expect(anthropicCalls).toBe(0);
  });
}
