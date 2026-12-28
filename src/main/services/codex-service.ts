import { execFile, spawn } from "child_process";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { promisify } from "util";
import * as chrono from "chrono-node";
import semver from "semver";
import { z } from "zod";
import type { AiProblem } from "../../shared/agent-types";
import { AiProblemError, setAiProblem } from "./ai-problem";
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

/** How soon to see whether something that isn't bound to a time is over. */
const RECHECK_MS = 60_000;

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
}

/**
 * Codex bills a paid API account instead of the ChatGPT plan when it was signed
 * in with an API key, or when CODEX_API_KEY is set even alongside a plan login.
 * Matches only the plan login; "Not logged in" and API-key logins must not pass.
 */
function isPlanLogin(statusText: string): boolean {
  return /logged in using chatgpt/i.test(statusText);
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

/** Whether the local-access restrictions are known to work on the installed CLI. */
async function isSupportedCodexCli(cliPath: string): Promise<boolean> {
  const { stdout } = await execFileAsync(cliPath, ["--version"], { timeout: 10_000 });
  const version = semver.coerce(stdout, { includePrerelease: true });
  return version !== null && semver.gte(version, MIN_CODEX_CLI_VERSION);
}

/**
 * What the user has to fix before Codex can run on their plan, or null if it can.
 * Looks only at this computer. ChatGPT may still refuse, see toAiProblem.
 */
export async function findCodexProblem(cliPath?: string): Promise<AiProblem | null> {
  const retryAt = Date.now() + RECHECK_MS;
  const auth = await getCodexAuthStatus(cliPath || "codex");
  if (!auth.cliAvailable) {
    return {
      message: "Codex isn’t installed. Install it, then run “codex login” and choose ChatGPT.",
      retryAt,
    };
  }
  if (!(await isSupportedCodexCli(cliPath || "codex"))) {
    return { message: "Codex is out of date. Run “codex update”.", retryAt };
  }
  if (!auth.authenticated) {
    return {
      message:
        "Codex isn’t signed in with your ChatGPT plan. Run “codex login” and choose ChatGPT.",
      retryAt,
    };
  }
  return null;
}

export async function runCodexExec(
  prompt: string,
  opts: CodexExecOptions = {},
): Promise<CodexExecResult> {
  const cliPath = opts.cliPath || "codex";
  const run = { ...opts, cliPath, timeoutMs: opts.timeoutMs ?? 120_000 };

  // Checked on every run: the login can change outside Exo at any time, and
  // this takes about 100ms against a request of several seconds.
  const setupProblem = await findCodexProblem(cliPath);
  if (setupProblem) stopFor(setupProblem);

  try {
    const result = await runCodexExecOnce(prompt, run).catch((error: unknown) => {
      // Some app flows pass an Anthropic model id into Codex (or users may set an
      // unsupported model in Settings). Retry once without --model so Codex can use
      // its own default model.
      if (!opts.model || !isUnsupportedModelError(reasonOf(error))) throw error;
      log.warn(
        `[Codex] Model "${opts.model}" is unsupported; retrying request with Codex default model`,
      );
      return runCodexExecOnce(prompt, { ...run, model: undefined });
    });
    setAiProblem(null);
    return result;
  } catch (error) {
    if (opts.signal?.aborted) throw error;
    const reason = reasonOf(error);
    log.warn(`[Codex] Request failed: ${reason}`);
    const problem = toAiProblem(reason);
    if (problem) stopFor(problem);
    throw new Error(
      isUnsupportedModelError(reason)
        ? "ChatGPT doesn’t offer this model. Choose another in Settings."
        : reason,
    );
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stopFor(problem: AiProblem): never {
  setAiProblem(problem);
  throw new AiProblemError(problem);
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
        // Without a connection, Codex says so and waits for one, however long it takes
        reject(new Error(readFailure(stdout) ?? "ChatGPT took too long to answer."));
        return;
      }
      if (code !== 0) {
        const msg = readFailure(stdout) ?? (stderr || stdout).trim();
        reject(new Error(msg || `codex exited with code ${code}`));
        return;
      }

      const answer = readAnswer(stdout);
      if (!answer.text.trim()) {
        reject(new Error("ChatGPT gave no answer."));
        return;
      }
      resolve(answer);
    });

    child.stdin.write(prompt);
    child.stdin.end();
  });
}

export async function testCodexConnection(
  opts: Pick<CodexExecOptions, "cliPath" | "model"> = {},
): Promise<void> {
  await runCodexExec("Reply with exactly READY and nothing else.", { ...opts, timeoutMs: 60_000 });
}

const LIMIT_REACHED = "You’ve reached your ChatGPT plan’s limit.";
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/**
 * Codex passes on why ChatGPT refused only as text. These are the reasons that have
 * nothing to do with the request, so every other one would end the same way.
 */
export function toAiProblem(reason: string, now = new Date()): AiProblem | null {
  const retryAt = now.getTime() + RECHECK_MS;

  if (/usage limit|out of credits|spend (cap|limit)|quota exceeded/i.test(reason)) {
    // "5:27 PM" today, or "Dec 31st, 2026 3:27 PM". Codex leaves out times it doesn't know.
    const resetsAt = chrono.parseDate(reason.split(/try again at /i)[1] ?? "", now);
    if (!resetsAt) {
      return {
        message: `${LIMIT_REACHED} Exo tries again every 15 minutes.`,
        retryAt: now.getTime() + 15 * 60_000,
      };
    }
    const isToday = resetsAt.toDateString() === now.toDateString();
    return {
      message: `${LIMIT_REACHED} It resets ${isToday ? "" : `${DAY.format(resetsAt)} `}at ${CLOCK.format(resetsAt)}.`,
      // Codex names the minute, and the reset comes at some second of it
      retryAt: Math.max(resetsAt.getTime() + RECHECK_MS, retryAt),
    };
  }
  if (/upgrade to plus/i.test(reason)) {
    return { message: "Your ChatGPT plan doesn’t include Codex. Plus and above do.", retryAt };
  }
  if (/sign in again/i.test(reason)) {
    return {
      message: "Codex is signed out. Run “codex login” and choose ChatGPT.",
      retryAt,
    };
  }
  if (/unknown feature flag/i.test(reason)) {
    // One of NO_LOCAL_ACCESS_FLAGS is gone, so nothing was sent
    return { message: "This version of Codex is too new for Exo. Update Exo.", retryAt };
  }
  if (
    /waiting for network|error sending request|\b(429|503) [A-Z]|at capacity|high demand/i.test(
      reason,
    )
  ) {
    return { message: "ChatGPT isn’t answering. Exo keeps trying.", retryAt };
  }
  return null;
}

function isUnsupportedModelError(message: string): boolean {
  return /model is not supported|unsupported model|unknown model/i.test(message);
}

/** What Codex prints is one event per line. */
function readEvents(stdout: string): unknown[] {
  return stdout.split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return []; // Blank, or not an event
    }
  });
}

const FailureSchema = z.union([
  z
    .object({ type: z.literal("turn.failed"), error: z.object({ message: z.string() }) })
    .transform(({ error }) => error.message),
  z.object({ type: z.literal("error"), message: z.string() }).transform(({ message }) => message),
]);

/**
 * Why a run failed, from Codex's own events. What it writes beside them, to stderr, can
 * be about something else: 0.180.0 always puts a warning about approvals there.
 */
function readFailure(stdout: string): string | undefined {
  return readEvents(stdout)
    .flatMap((event) => {
      const failure = FailureSchema.safeParse(event);
      return failure.success ? [failure.data] : [];
    })
    .at(-1); // The ones before it are about attempts that were repeated
}

const AnswerSchema = z.object({
  type: z.literal("item.completed"),
  item: z.object({ type: z.literal("agent_message"), text: z.string() }),
});
const UsageSchema = z.object({
  type: z.literal("turn.completed"),
  usage: z.object({
    input_tokens: z.number().default(0),
    output_tokens: z.number().default(0),
    cached_input_tokens: z.number().default(0),
  }),
});

function readAnswer(stdout: string): CodexExecResult {
  const result: CodexExecResult = {
    text: "",
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
  };
  for (const event of readEvents(stdout)) {
    const answer = AnswerSchema.safeParse(event);
    if (answer.success) result.text = answer.data.item.text;
    const turn = UsageSchema.safeParse(event);
    if (turn.success) {
      const { cached_input_tokens, ...usage } = turn.data.usage;
      // Codex exposes cached_input_tokens; map to read-cache field for shared reporting.
      result.usage = { ...result.usage, ...usage, cache_read_input_tokens: cached_input_tokens };
    }
  }
  return result;
}
