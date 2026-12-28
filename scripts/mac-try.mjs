// Temporary: tries the connection for agents on a real Mac. Publishes nothing. Removed again afterwards.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";

const MAC = process.platform === "darwin";
// It replaces the installed app and its settings, so never on anybody's own Mac
if (MAC && process.env.GITHUB_ACTIONS !== "true") throw new Error("Only for GitHub's test Macs");

const T0 = Date.now();
const say = (...words) => console.log(`${((Date.now() - T0) / 1000).toFixed(1)}s`, ...words);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sh = (command, timeout = 60_000) => {
  try {
    return execSync(`${command} 2>&1`, { timeout, encoding: "utf8", shell: "/bin/bash" }).trim();
  } catch (error) {
    return `exit ${error.status ?? error.signal}: ${error.stdout ?? ""}`.trim();
  }
};
const picture = (name, file) => {
  sh(`sips -s format jpeg -s formatOptions 60 -Z 1600 ${file} --out /tmp/picture.jpg`);
  if (!fs.existsSync("/tmp/picture.jpg")) return say("no picture", name);
  const data = fs.readFileSync("/tmp/picture.jpg").toString("base64");
  fs.rmSync("/tmp/picture.jpg");
  console.log(`PICTURE ${name}`);
  for (let at = 0; at < data.length; at += 2000) console.log(`PIC ${data.slice(at, at + 2000)}`);
  console.log("PICTURE-END");
};
const screen = (name) => {
  if (!MAC) return;
  sh("rm -f /tmp/screen.png; screencapture -x /tmp/screen.png");
  picture(name, "/tmp/screen.png");
};
const part = async (name, run) => {
  say(`=== ${name}`);
  try {
    await run();
  } catch (error) {
    say(`${name} BROKE OFF:`, String(error?.stack ?? error).slice(0, 700));
  }
};

const APP = "/Applications/Exo.app";
const HOME = homedir();
const SUPPORT = MAC ? `${HOME}/Library/Application Support` : `${HOME}/.config`;
const claudeApp = `${SUPPORT}/Claude/claude_desktop_config.json`;
const events = (command) =>
  MAC ? sh(`osascript -e 'tell application "System Events" to ${command}'`, 20_000) : "-";
const front = () => events("get name of first process whose frontmost is true");
const windows = () => (MAC ? sh("/tmp/windows") : "-");
const running = () =>
  sh(`pgrep -f "Exo.app/Contents/MacOS/Exo( |$)" || true`).split("\n").filter(Boolean).length;
let started;
const openExo = () => {
  if (MAC) return sh(`open --env EXO_DEMO_MODE=true ${APP} --args --remote-debugging-port=9333`);
  started = spawn(process.env.EXE, ["--no-sandbox", "--remote-debugging-port=9333"], {
    env: { ...process.env, EXO_DEMO_MODE: "true" },
    stdio: "ignore",
  });
};
const note = "/tmp/note.txt";
const toOtherApp = async () => {
  if (!MAC) return;
  sh(`open -a TextEdit ${note}`);
  await wait(1500);
};

/** Without Playwright, because that tells every page that it has the keyboard. */
const inWindow = async (expression) => {
  const targets = await (await fetch("http://127.0.0.1:9333/json")).json();
  const target = targets.find(({ type, url }) => type === "page" && !url.startsWith("devtools"));
  if (!target) return "no window";
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) =>
    Object.assign(socket, { onopen: resolve, onerror: reject }),
  );
  const answer = new Promise((resolve) => {
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id === 1) resolve(message.result);
    };
  });
  const params = { expression, awaitPromise: true, returnByValue: true };
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
  const { result, exceptionDetails } = await answer;
  socket.close();
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? "failed");
  return result.value;
};
const until = async (expression, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await inWindow(expression).catch(() => null)) === true) return true;
    await wait(200);
  }
  return false;
};
const state = `(() => {
  const text = (selector) => [...document.querySelectorAll(selector)].map((e) => e.innerText.replace(/\\s+/g, " "));
  return {
    keyboardIsHere: document.hasFocus(),
    rows: document.querySelectorAll(".inbox-row").length,
    open: text('.inbox-row[aria-current="true"] b').join(", "),
    message: text('[data-testid="inbox-notice"]').join(" / "),
  };
})()`;
const press = (label, inside = "document") =>
  `(() => { const b = [...${inside}.querySelectorAll("button")].find((b) => b.innerText.trim() === "${label}"); if (!b) return false; b.click(); return true; })()`;
const setting = (name) =>
  `[...document.querySelectorAll(".inbox-setting")].find((s) => s.innerText.trim().startsWith("${name}"))`;

const work = "/tmp/agent-work";
fs.mkdirSync(work, { recursive: true });
/** Claude Code starts nothing in a folder that its user hasn't approved. */
const trustFolder = () => {
  const settings = `${HOME}/.claude.json`;
  const own = JSON.parse(fs.readFileSync(settings, "utf8"));
  for (const folder of [work, `/private${work}`])
    own.projects = { ...own.projects, [folder]: { hasTrustDialogAccepted: true } };
  fs.writeFileSync(settings, JSON.stringify(own));
};
let setup;
let client;
const connect = async () => {
  await client?.close().catch(() => {});
  client = new Client({ name: "claude-ai", version: "1" });
  const start = Date.now();
  await client.connect(new StdioClientTransport({ ...setup, stderr: "inherit" }));
  say("an agent's program started in", Date.now() - start, "ms");
};
const ask = async (name, input = {}) => {
  const start = Date.now();
  const { content, isError } = await client.callTool({ name, arguments: input });
  const text = content
    .map((c) => c.text)
    .join(" ")
    .replace(/\s+/g, " ");
  say(`${name} (${Date.now() - start} ms)${isError ? " REFUSED" : ""}: ${text.slice(0, 210)}`);
};
const EMAIL = { ids: ["demo-casual-inbox"] };
const OTHER = { ids: ["demo-005"] };

const inboxIsThere = () => until(`document.querySelectorAll(".inbox-row").length > 5`, 40_000);
const letAgentsIn = async () => {
  if (MAC) events(`keystroke "," using command down`);
  else
    await inWindow(
      `window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }))`,
    );
  say(
    "settings open:",
    await until(`Boolean(document.querySelector('[data-testid="settings-panel"]'))`, 5000),
  );
  await inWindow(
    `[...document.querySelectorAll('[data-testid="settings-panel"] .inbox-row')].find((r) => r.innerText.startsWith("Agents")).click()`,
  );
  await until(`Boolean(${setting("Access")})`, 5000);
  await inWindow(press("On", setting("Access")));
  await wait(500);
};
/** Presses Connect, and tells what the page says then. */
const connectTo = async (name) => {
  const start = Date.now();
  await until(press("Connect", setting(name)), 10_000);
  const isDone = await until(`Boolean(${setting(name)}?.innerText.includes("Disconnect"))`, 8000);
  const text = JSON.stringify(await inWindow(`${setting(name)}.innerText`));
  say(`${name} connected:`, isDone, `${Date.now() - start} ms`, text);
};
// As the Claude app leaves it
const claudeAppIsThere = () => {
  fs.mkdirSync(`${SUPPORT}/Claude`, { recursive: true });
  const settings = { theme: "dark", mcpServers: { other: { command: "x" } } };
  fs.writeFileSync(claudeApp, JSON.stringify(settings));
};
const claudeAppSettings = () => fs.readFileSync(claudeApp, "utf8").replace(/\s+/g, " ");
const quitExo = async () => {
  if (MAC) sh(`osascript -e 'tell application "${APP}" to quit'`, 20_000);
  else started.kill("SIGTERM");
  for (let n = 0; n < 60 && running() > 0; n++) await wait(250);
};

if (MAC) {
  say(sh("sw_vers"), sh("uname -m"), sh("system_profiler SPDisplaysDataType | grep -i resolution"));
  // Front to back, the windows on screen
  fs.writeFileSync(
    "/tmp/windows.swift",
    `import CoreGraphics
let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let normal = all.filter { ($0[kCGWindowLayer as String] as? Int) == 0 }
print(normal.map { ($0[kCGWindowOwnerName as String] as? String) ?? "?" }.joined(separator: " > "))
`,
  );
  say("window list:", sh("swiftc -o /tmp/windows /tmp/windows.swift", 240_000) || "ok");
  sh(`rm -rf ${APP}; ditto "${process.cwd()}/release/mac-arm64/Exo.app" ${APP}; xattr -cr ${APP}`);
  await part("with the Claude app, but nothing for the terminal", async () => {
    say("already here:", sh("which codex claude") || "neither");
    openExo();
    say("the inbox is there:", await inboxIsThere());
    await wait(1500);
    await letAgentsIn();
    await connectTo("ChatGPT");
    await connectTo("Claude");
    say("no Claude app either, so nothing was made:", !fs.existsSync(`${SUPPORT}/Claude`));
    claudeAppIsThere();
    await connectTo("Claude");
    screen("only-the-claude-app");
    say("the Claude app's settings:", claudeAppSettings());
    await inWindow(press("Disconnect", setting("Claude")));
    await wait(1500);
    say("and after Disconnect:", claudeAppSettings());
    await inWindow(press("Off", setting("Access")));
    await wait(500);
    await quitExo();
  });
  say(sh("npm i -g @openai/codex @anthropic-ai/claude-code | tail -2", 400_000));
  // As on a Mac where both were installed in the terminal
  fs.appendFileSync(`${HOME}/.zprofile`, `\nexport PATH="${sh("dirname $(which codex)")}:$PATH"\n`);
}
say("codex", sh("codex --version"), "claude", sh("claude --version"));
claudeAppIsThere();
fs.writeFileSync(note, "");

await part("open it like from the Finder", async () => {
  openExo();
  say("the inbox is there:", await inboxIsThere());
  await wait(2500);
  say("in front:", front(), "| windows:", windows(), "|", JSON.stringify(await inWindow(state)));
  setup = (await inWindow("window.api.agentAccess.getConnections()")).setup;
  say("setup:", JSON.stringify(setup), "length", setup.args[1].length);
  await connect();
  await ask("list_mail");
});

await part("turn it on and connect both, in Settings", async () => {
  await letAgentsIn();
  await connectTo("ChatGPT");
  await connectTo("Claude");
  screen("settings");
  say("codex:", sh("codex mcp get exo --json").replace(/\s+/g, " ").slice(0, 500));
  say("the Claude app's settings:", claudeAppSettings());
  trustFolder();
  say(
    "claude mcp list:",
    sh(`cd ${work} && claude mcp list`, 90_000)
      .split("\n")
      .filter((l) => /exo/i.test(l))
      .join(" ")
      .slice(-120),
  );
  say("only for this user:", sh(`ls -la "${setup.args[1]}"`));
});

await part("an agent at work while the user is in Exo", async () => {
  await ask("list_mail");
  await ask("read_conversation", { id: "demo-casual-inbox" });
  await ask("write_reply", { id: "demo-casual-inbox", text: "Friday works. 12:30?" });
  await ask("snooze", { ids: ["demo-012"], until: "2027-01-04T09:00" });
  await wait(300);
  say(JSON.stringify(await inWindow(state)));
  await ask("show_in_exo", EMAIL);
  await wait(500);
  say("nothing changed on the page:", JSON.stringify(await inWindow(state)));
  say("in the Dock:", events("get name of every process whose background only is false"));
  await inWindow(press("Show"));
  await wait(500);
  say("after Show:", JSON.stringify(await inWindow(state)));
});

const showFrom = async (name, email) => {
  say(
    `${name}, before: in front:`,
    front(),
    "| windows:",
    windows(),
    "|",
    JSON.stringify(await inWindow(state)),
  );
  await ask("show_in_exo", email);
  await wait(1500);
  say(
    `${name}, after: in front:`,
    front(),
    "| windows:",
    windows(),
    "|",
    JSON.stringify(await inWindow(state)),
  );
};
const type = async (letters) => {
  events(`keystroke "${letters}"`);
  await wait(700);
  const typed = events(
    `get value of text area 1 of scroll area 1 of window 1 of process "TextEdit"`,
  );
  say(
    "typed",
    letters,
    "and it arrived in:",
    front(),
    JSON.stringify(typed),
    "| Exo:",
    JSON.stringify(await inWindow(state)),
  );
};
if (MAC) {
  await part("typing in another app", async () => {
    await toOtherApp();
    await showFrom("typing", OTHER);
    await type("e hello e");
    screen("typing-in-another-app");
  });
  await part("Exo minimized", async () => {
    events(`set value of attribute "AXMinimized" of window 1 of process "Exo" to true`);
    await wait(1500);
    await toOtherApp();
    await showFrom("minimized", EMAIL);
    await type("e hello e");
    screen("was-minimized");
  });
  await part("Exo hidden", async () => {
    events(`set visible of process "Exo" to false`);
    await wait(1000);
    await toOtherApp();
    await showFrom("hidden", OTHER);
    await type("e hello e");
    screen("was-hidden");
  });
  await part("another app on the full screen", async () => {
    await toOtherApp();
    events(`set value of attribute "AXFullScreen" of window 1 of process "TextEdit" to true`);
    await wait(3000);
    await showFrom("full screen", EMAIL);
    await type("e hello e");
    screen("other-app-on-full-screen");
    events(`set value of attribute "AXFullScreen" of window 1 of process "TextEdit" to false`);
    await wait(3000);
  });
  await part("the window closed, and opened again", async () => {
    sh(`open ${APP}`);
    await wait(1500);
    events(`click (first button of window 1 of process "Exo" whose subrole is "AXCloseButton")`);
    await wait(1500);
    say("windows:", windows(), "| Exo runs:", running());
    await ask("list_mail");
    sh(`open ${APP}`);
    say(
      "the inbox is there again:",
      await until(`document.querySelectorAll(".inbox-row").length > 5`),
    );
    await wait(1000);
    await ask("list_mail");
    say(JSON.stringify(await inWindow(state)));
  });
}

await part("the real programs, with a stand-in for the AI behind them", async () => {
  const plan = [
    ["list_mail", {}],
    ["write_reply", { id: "demo-casual-inbox", text: "Friday works. 1:00?" }],
    ["snooze", { ids: ["demo-004"], until: "2027-01-05T09:00" }],
  ];
  const seen = { codex: 0, claude: 0, told: [] };
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const send = (type, data) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    if (request.url.startsWith("/v1/responses")) {
      seen.codex++;
      if (text.includes("Start with list_mail")) seen.told.push("codex");
      const input = body.input ?? [];
      const step = input.filter(({ type }) => type === "function_call_output").length;
      const searches = input.filter(({ type }) => type === "tool_search_output");
      const tools = [
        ...(body.tools ?? []),
        ...searches.flatMap(({ tools }) => tools ?? []),
      ].flatMap((tool) =>
        tool.type === "namespace"
          ? tool.tools.map((t) => ({ ...t, namespace: tool.name }))
          : [tool],
      );
      const [name, values] = plan[step] ?? [];
      const tool = name && tools.find((t) => t.name?.endsWith(name));
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("response.created", { response: { id: `r${step}` } });
      const item =
        searches.length === 0 && !tool && name
          ? {
              type: "tool_search_call",
              call_id: "s0",
              status: "completed",
              execution: "client",
              arguments: { query: "exo mail inbox reply snooze", limit: 20 },
            }
          : tool
            ? {
                type: "function_call",
                name: tool.name,
                ...(tool.namespace ? { namespace: tool.namespace } : {}),
                arguments: JSON.stringify(values),
                call_id: `c${step}`,
              }
            : {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: `Done after ${step} actions.` }],
              };
      send("response.output_item.done", { item });
      send("response.completed", {
        response: { id: `r${step}`, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } },
      });
      return response.end();
    }
    if (request.url.startsWith("/v1/messages") && !request.url.includes("count_tokens")) {
      seen.claude++;
      if (text.includes("Start with list_mail")) seen.told.push("claude");
      const results = body.messages
        .flatMap(({ content }) => (Array.isArray(content) ? content : []))
        .filter(({ type }) => type === "tool_result").length;
      const search = (body.tools ?? []).find(({ name }) => name === "ToolSearch");
      const step = search ? results - 1 : results;
      const [name, values] =
        search && results === 0
          ? [
              "ToolSearch",
              { query: "select:mcp__exo__list_mail,mcp__exo__write_reply,mcp__exo__snooze" },
            ]
          : (plan[step] ?? []);
      const tool = name && (name === "ToolSearch" ? name : `mcp__exo__${name}`);
      response.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", {
        message: {
          id: `m${step}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      });
      send("content_block_start", {
        index: 0,
        content_block: tool
          ? { type: "tool_use", id: `t${step}`, name: tool, input: {} }
          : { type: "text", text: "" },
      });
      send("content_block_delta", {
        index: 0,
        delta: tool
          ? { type: "input_json_delta", partial_json: JSON.stringify(values) }
          : { type: "text_delta", text: `Done after ${step} actions.` },
      });
      send("content_block_stop", { index: 0 });
      send("message_delta", {
        delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null },
        usage: { output_tokens: 1 },
      });
      send("message_stop", {});
      return response.end();
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ input_tokens: 1, data: [], models: [] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const env = {
    HOME,
    CODEX_HOME: process.env.CODEX_HOME ?? `${HOME}/.codex`,
    PATH: process.env.PATH,
    FAKE_KEY: "none",
    ANTHROPIC_API_KEY: "none",
    ANTHROPIC_BASE_URL: base,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    LANG: "en_US.UTF-8",
  };
  const run = (program, args) =>
    new Promise((done) => {
      const child = spawn(program, args, { env, cwd: work, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (data) => (out += data));
      child.stderr.on("data", (data) => (out += data));
      const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
      child.on("close", (code) => {
        clearTimeout(timer);
        done(
          `exit ${code}: ${out.split("\n").filter(Boolean).slice(-6).join(" / ").slice(0, 700)}`,
        );
      });
    });
  const codexArgs = [
    "exec",
    "--skip-git-repo-check",
    "-c",
    `model="gpt-5.5"`,
    "-c",
    `model_provider="fake"`,
    "-c",
    `model_providers.fake={name="fake",base_url="${base}/v1",wire_api="responses",env_key="FAKE_KEY"}`,
    "What needs me today?",
  ];
  say("Codex:", await run("codex", codexArgs));
  say(JSON.stringify(await inWindow(state)));
  await inWindow(press("Undo"));
  await wait(500);
  say("after Undo:", JSON.stringify(await inWindow(state)));
  say(
    "Claude Code:",
    await run("claude", [
      "-p",
      "What needs me today?",
      "--model",
      "claude-sonnet-5-6",
      "--allowedTools",
      "mcp__exo",
    ]),
  );
  say(JSON.stringify(await inWindow(state)));
  say("requests to the stand-in:", JSON.stringify({ ...seen, told: [...new Set(seen.told)] }));
  server.close();
});

await part("disconnect and quit", async () => {
  await inWindow(`window.api.agentAccess.disconnect("chatgpt")`);
  await inWindow(`window.api.agentAccess.disconnect("claude")`);
  say("codex afterwards:", sh("codex mcp get exo --json").replace(/\s+/g, " ").slice(0, 160));
  say("the Claude app's settings:", claudeAppSettings());
  const start = Date.now();
  if (MAC) sh(`osascript -e 'tell application "${APP}" to quit'`, 20_000);
  else started.kill("SIGTERM");
  while (fs.existsSync(setup.args[1]) && Date.now() - start < 15_000) await wait(50);
  say("quit took", Date.now() - start, "ms, the way in is gone:", !fs.existsSync(setup.args[1]));
  await ask("list_mail");
  await client.close();
  await wait(1000);
  say("Exo programs left:", MAC ? running() : "-");
});

say("done");
process.exit(0);
