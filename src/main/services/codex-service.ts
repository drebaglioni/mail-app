import { execFile, spawn } from "child_process";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { promisify } from "util";
import semver from "semver";
import { createLogger } from "./logger";

const log = createLogger("codex-service");
const execFileAsync = promisify(execFile);

/**
 * Oldest Codex CLI on which every restriction below was checked to take effect.
 * 0.150.0 accepts the same flags but still offers tools for reading installed
 * skills, so "the CLI didn't reject the flags" is not a sufficient check.
 */
const MIN_CODEX_CLI_VERSION = "0.160.0";

/**
 * Prompts contain email text from arbitrary senders, so the model must not be
 * able to reach the user's files. The read-only sandbox only blocks writes, and
 * disabling shell_tool alone leaves other ways to read: view_image opens any
 * path, and apps, plugins and MCP servers bring their own tools.
 */
const NO_LOCAL_ACCESS_FLAGS = ["shell_tool", "view_image", "apps", "plugins"].flatMap((feature) => [
  "--disable",
  feature,
]);

/**
 * apply_patch has no feature flag, and it reports whether given text exists in a
 * file. Running with no execution environment makes it (and any other tool that
 * touches the machine) fail. This setting is undocumented, hence the flags above
 * as well.
 */
const NO_LOCAL_ACCESS_ENV = { CODEX_EXEC_SERVER_URL: "none" };

export interface CodexAuthStatus {
  cliAvailable: boolean;
  authenticated: boolean;
  statusText?: string;
}

export interface CodexExecOptions {
  model?: string;
  cliPath?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface CodexExecResult {
  text: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
  rawStdout: string;
  rawStderr: string;
}

/**
 * Codex bills a paid API account instead of the ChatGPT plan when it was signed
 * in with an API key, or when CODEX_API_KEY is set even alongside a plan login.
 * Matches only the plan login; "Not logged in" and API-key logins must not pass.
 */
function isPlanLogin(statusText: string): boolean {
  return /logged in using chatgpt/i.test(statusText);
}

/** What the user has to fix before Codex can run on their plan, or null if it can. */
export function getCodexLoginProblem(auth: CodexAuthStatus): string | null {
  if (!auth.cliAvailable) {
    return "Codex isn't installed. Install it, then run “codex login” and choose ChatGPT.";
  }
  if (!auth.authenticated) {
    return "Codex isn't signed in with your ChatGPT plan. Run “codex login” and choose ChatGPT.";
  }
  return null;
}

function envWithoutApiKeys(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.CODEX_API_KEY;
  delete env.OPENAI_API_KEY;
  return env;
}

export async function getCodexAuthStatus(cliPath: string = "codex"): Promise<CodexAuthStatus> {
  return new Promise((resolve) => {
    execFile(cliPath, ["login", "status"], { timeout: 10_000 }, (error, stdout, stderr) => {
      if (error) {
        const anyErr = error as NodeJS.ErrnoException;
        if (anyErr.code === "ENOENT") {
          resolve({ cliAvailable: false, authenticated: false });
          return;
        }
        const text = (stderr || stdout || error.message || "").trim();
        resolve({
          cliAvailable: true,
          authenticated: isPlanLogin(text),
          statusText: text || undefined,
        });
        return;
      }

      const text = (stdout || stderr || "").trim();
      resolve({
        cliAvailable: true,
        authenticated: isPlanLogin(text),
        statusText: text || undefined,
      });
    });
  });
}

/** Refuses to run on a CLI where the local-access restrictions are unverified. */
async function assertSupportedCodexCli(cliPath: string, signal?: AbortSignal): Promise<void> {
  const { stdout } = await execFileAsync(cliPath, ["--version"], { timeout: 10_000, signal });
  const version = semver.coerce(stdout, { includePrerelease: true });
  if (version && semver.gte(version, MIN_CODEX_CLI_VERSION)) return;

  throw new Error(
    `Codex CLI ${version?.version ?? "(unknown version)"} is not supported. Exo needs ${MIN_CODEX_CLI_VERSION} or newer to stop emails from making Codex read files on this computer. Update it (for example: npm install -g @openai/codex@latest) and retry.`,
  );
}

export async function runCodexExec(
  prompt: string,
  opts: CodexExecOptions = {},
): Promise<CodexExecResult> {
  const cliPath = opts.cliPath || "codex";
  const timeoutMs = opts.timeoutMs ?? 120_000;

  // Checked on every run: the login can change outside Exo at any time, and
  // this takes about 50ms against a request of several seconds.
  const loginProblem = getCodexLoginProblem(await getCodexAuthStatus(cliPath));
  if (loginProblem) throw new Error(loginProblem);
  await assertSupportedCodexCli(cliPath, opts.signal);

  try {
    return await runCodexExecOnce(prompt, {
      ...opts,
      cliPath,
      timeoutMs,
      model: opts.model,
    });
  } catch (firstError) {
    const firstMessage = firstError instanceof Error ? firstError.message : String(firstError);

    // Some app flows pass an Anthropic model id into Codex (or users may set an
    // unsupported model in Settings). Retry once without --model so Codex can use
    // its own configured default model.
    if (opts.model && isUnsupportedModelError(firstMessage)) {
      log.warn(
        `[Codex] Model "${opts.model}" is unsupported; retrying request with Codex default model`,
      );
      try {
        return await runCodexExecOnce(prompt, {
          ...opts,
          cliPath,
          timeoutMs,
          model: undefined,
        });
      } catch (retryError) {
        const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
        throw new Error(normalizeCodexError(retryMessage));
      }
    }

    throw new Error(normalizeCodexError(firstMessage));
  }
}

type ResolvedCodexExecOptions = CodexExecOptions &
  Required<Pick<CodexExecOptions, "cliPath" | "timeoutMs">>;

async function runCodexExecOnce(
  prompt: string,
  opts: ResolvedCodexExecOptions,
): Promise<CodexExecResult> {
  // Codex loads AGENTS.md and .codex/ config from its working directory, and puts
  // the path in the prompt, so give it an empty one rather than wherever Exo runs.
  const cwd = await mkdtemp(join(tmpdir(), "exo-codex-"));
  try {
    return await spawnCodexExec(prompt, opts, cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch((err: unknown) =>
      log.warn({ err }, "[Codex] Could not remove temporary working directory"),
    );
  }
}

async function spawnCodexExec(
  prompt: string,
  opts: ResolvedCodexExecOptions,
  cwd: string,
): Promise<CodexExecResult> {
  const args: string[] = [
    ...NO_LOCAL_ACCESS_FLAGS,
    "--sandbox",
    "read-only",
    "--ask-for-approval",
    "never",
    "exec",
    "--skip-git-repo-check",
    "--ephemeral",
    // config.toml is where MCP servers are declared. Login still comes from
    // CODEX_HOME, except for users whose config.toml moves it to the keychain.
    "--ignore-user-config",
    "--json",
  ];

  if (opts.model) {
    args.push("--model", opts.model);
  }
  args.push("-");

  return new Promise((resolve, reject) => {
    const child = spawn(opts.cliPath, args, {
      cwd,
      env: { ...envWithoutApiKeys(), ...NO_LOCAL_ACCESS_ENV },
      stdio: ["pipe", "pipe", "pipe"],
      signal: opts.signal,
    });

    let stdout = "";
    let stderr = "";
    let killedByTimeout = false;

    const timer = setTimeout(() => {
      killedByTimeout = true;
      child.kill("SIGTERM");
    }, opts.timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (killedByTimeout) {
        reject(new Error(`Codex request timed out after ${opts.timeoutMs}ms`));
        return;
      }
      if (code !== 0) {
        const msg = (stderr || stdout || "").trim();
        reject(new Error(msg || `codex exited with code ${code}`));
        return;
      }

      const parsed = parseCodexJsonl(stdout);
      resolve({
        text: parsed.text,
        usage: parsed.usage,
        rawStdout: stdout,
        rawStderr: stderr,
      });
    });

    child.stdin.write(prompt);
    child.stdin.end();
  });
}

export async function testCodexConnection(
  opts: Pick<CodexExecOptions, "cliPath" | "model"> = {},
): Promise<void> {
  const res = await runCodexExec("Reply with exactly READY and nothing else.", {
    ...opts,
    timeoutMs: 20_000,
  });
  const answer = res.text.trim();
  if (!answer) {
    throw new Error("Codex returned an empty response");
  }
  log.info(`[Codex] Health response: ${answer.slice(0, 120)}`);
}

function normalizeCodexError(message: string): string {
  if (
    /model is not supported when using Codex with a ChatGPT account/i.test(message) ||
    /invalid_request_error/i.test(message) ||
    /claude-opus-4-6/i.test(message)
  ) {
    return "The selected model is not supported by Codex. Exo retried with Codex's default model, but the request still failed. Set a supported model in Settings (for example: o3) and retry.";
  }
  if (
    /not inside a trusted directory/i.test(message) ||
    /--skip-git-repo-check was not specified/i.test(message)
  ) {
    return "Codex blocked this run because the current directory is not trusted. Exo now passes --skip-git-repo-check automatically; if this persists, update Codex CLI and retry.";
  }
  if (/unknown feature flag/i.test(message)) {
    return `This Codex CLI version no longer recognizes a setting Exo uses to block file access, so the request was not run. Update Exo, or install an earlier Codex CLI (${MIN_CODEX_CLI_VERSION} or newer). Details: ${message}`;
  }
  return message;
}

function isUnsupportedModelError(message: string): boolean {
  return (
    /model is not supported when using Codex with a ChatGPT account/i.test(message) ||
    /invalid_request_error/i.test(message) ||
    /unsupported model/i.test(message) ||
    /unknown model/i.test(message) ||
    /claude-opus-4-6/i.test(message)
  );
}

function parseCodexJsonl(stdout: string): {
  text: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
} {
  let lastText = "";
  let usage: Record<string, number> = {};

  const lines = stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    try {
      const evt = JSON.parse(line) as Record<string, unknown>;
      if (evt.type === "item.completed") {
        const item = evt.item as Record<string, unknown> | undefined;
        if (item?.type === "agent_message" && typeof item.text === "string") {
          lastText = item.text;
        }
      }
      if (evt.type === "turn.completed") {
        const evtUsage = evt.usage as Record<string, number> | undefined;
        if (evtUsage) {
          usage = evtUsage;
        }
      }
    } catch {
      // Ignore malformed JSONL rows.
    }
  }

  const fallback = stdout.trim();
  return {
    text: lastText || fallback,
    usage: {
      input_tokens: usage.input_tokens || 0,
      output_tokens: usage.output_tokens || 0,
      // Codex exposes cached_input_tokens; map to read-cache field for shared reporting.
      cache_read_input_tokens: usage.cached_input_tokens || 0,
      cache_creation_input_tokens: 0,
    },
  };
}
