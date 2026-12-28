// Temporary: follows the install steps with the published download on a real Mac. Removed again afterwards.
import { _electron, chromium } from "@playwright/test";
import { execSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

// It replaces the installed app, so never on anybody's own Mac
if (process.env.GITHUB_ACTIONS !== "true") throw new Error("Only for GitHub's test Macs");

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
  const made = sh(`sips -s format jpeg -s formatOptions 60 -Z 1600 ${file} --out /tmp/picture.jpg`);
  if (!fs.existsSync("/tmp/picture.jpg")) return say("no picture", name, made);
  const data = fs.readFileSync("/tmp/picture.jpg").toString("base64");
  fs.rmSync("/tmp/picture.jpg");
  console.log(`PICTURE ${name}`);
  for (let at = 0; at < data.length; at += 2000) console.log(`PIC ${data.slice(at, at + 2000)}`);
  console.log("PICTURE-END");
};
const screen = (name) => {
  sh("rm -f /tmp/screen.png; screencapture -x /tmp/screen.png");
  picture(name, "/tmp/screen.png");
};
const only = process.env.ONLY ?? "";
const part = async (name, run) => {
  if (!name.includes(only)) return;
  say(`=== ${name}`);
  try {
    await run();
  } catch (error) {
    say(`${name} BROKE OFF:`, String(error).slice(0, 600));
  }
};
const APP = "/Applications/Exo.app";
const running = () => sh("pgrep -f Exo.app/Contents/MacOS/Exo || true").split("\n").filter(Boolean);
const quit = async () => {
  const start = Date.now();
  sh(`osascript -e 'tell application "${APP}" to quit'`, 15_000);
  while (running().length && Date.now() - start < 15_000) await wait(100);
  say("quit took", Date.now() - start, "ms, still running:", running().length);
  for (const pid of running()) sh(`kill -9 ${pid}`);
};
const install = (from) => {
  sh(`rm -rf ${APP}; ditto "${from}" ${APP}`);
  // What a browser puts on whatever it downloads
  const mark = `0083;${Math.floor(Date.now() / 1000).toString(16)};Safari;${randomUUID()}`;
  sh(`xattr -r -w com.apple.quarantine '${mark}' ${APP}`);
};
const open = (extra = "") =>
  sh(
    `open ${extra.includes("--env") ? extra : ""} ${APP} ${extra.includes("--args") ? extra : ""}`,
  );
/** Runs something in the window of an app that was opened like from the Finder. */
const inWindow = async (run, tries = 60) => {
  for (let i = 0; i < tries; i++) {
    try {
      const browser = await chromium.connectOverCDP("http://127.0.0.1:9333", { timeout: 3000 });
      const pages = browser.contexts().flatMap((context) => context.pages());
      for (const page of pages) {
        if (await page.evaluate(() => Boolean(window.api)).catch(() => false)) {
          const result = await run(page);
          await browser.close();
          return result;
        }
      }
      await browser.close();
    } catch {
      /* not there yet */
    }
    await wait(500);
  }
  return "no window";
};

say(sh("sw_vers"), sh("uname -m"), sh("system_profiler SPDisplaysDataType | grep -i resolution"));
say("first-open check was:", sh("spctl --status"));
sh("sudo spctl --global-enable");
say("first-open check is:", sh("spctl --status"));

const VERSION = process.env.VERSION;
const release = `https://github.com/drebaglioni/mail-app/releases/download`;
const get = (version, name) => {
  const url = `${release}/v${version}/exo-${version}-arm64-mac.dmg`;
  say(
    sh(
      `curl -sSL -o /tmp/${name}.dmg ${url} && ls -l /tmp/${name}.dmg && shasum -a 256 /tmp/${name}.dmg`,
      180_000,
    ),
  );
  say(
    sh(
      `hdiutil attach -nobrowse -mountpoint /tmp/${name} /tmp/${name}.dmg | tail -1; ls /tmp/${name}`,
      120_000,
    ),
  );
};
/** Like a double click in the Finder, without waiting for whatever macOS asks. */
const doubleClick = () => {
  const child = spawn("open", [APP], { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (text) => say("open says:", String(text).trim()));
  child.stderr.on("data", (text) => say("open says:", String(text).trim()));
  return child;
};
const cancel = () =>
  sh(
    `osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Cancel" of window 1'`,
    20_000,
  );
const versionOf = () => sh(`defaults read ${APP}/Contents/Info CFBundleShortVersionString`);

/** Opens a freshly downloaded copy, presses Cancel on what macOS says, runs the command and opens it again. */
const steps = async (name, from) => {
  install(from);
  say("installed:", versionOf());
  const first = doubleClick();
  await wait(20_000);
  say("processes while macOS asks:", running().length);
  screen(`${name}-first-open`);
  say("Cancel:", cancel());
  await wait(3000);
  say("processes after Cancel:", running().length);
  screen(`${name}-cancelled`);
  first.kill();
  say("the command:", sh(`xattr -cr ${APP}`) || "ok");
  doubleClick();
  await wait(12_000);
  say("after the command, runs:", running().length > 0);
  screen(`${name}-after-the-command`);
  await quit();
};
/** The same with the command before the first opening, which should ask nothing. */
const commandFirst = async (name, from) => {
  install(from);
  say("the command:", sh(`xattr -cr ${APP}`) || "ok");
  doubleClick();
  await wait(12_000);
  say("command first, runs:", running().length > 0);
  screen(`${name}-command-first`);
  await quit();
};
const published = () =>
  sh(
    `curl -sIL -o /dev/null -w '%{http_code}' ${release}/v${VERSION}/exo-${VERSION}-arm64-mac.dmg`,
  ) === "200";
const building = () =>
  sh(
    `gh api "repos/drebaglioni/mail-app/actions/workflows/release.yml/runs?per_page=6" --jq '[.workflow_runs[] | select(.status=="in_progress")] | length'`,
  );

get("0.15.4", "old");
if (!published()) {
  // Macs are scarce, so this one may come before the build is over. 0.15.4 was packed the same way
  await part("command first, packed the same way", () =>
    commandFirst("same-way", "/tmp/old/Exo.app"),
  );
  await part("steps, packed the same way", () => steps("same-way", "/tmp/old/Exo.app"));
  const until = Date.now() + 14 * 60_000;
  // Between two steps of a build nothing runs for a moment, so once is not enough
  for (let idle = 0; idle < 4 && !published() && Date.now() < until; await wait(20_000))
    idle = building() === "0" ? idle + 1 : 0;
}
if (!published()) {
  say(`${VERSION} is not there yet. Release builds running: ${building()}`);
  process.exit(0);
}
get(VERSION, "new");
say(sh("lipo -archs /tmp/new/Exo.app/Contents/MacOS/Exo"));

await part("from 0.15.4 to the published one, and back", async () => {
  for (const [name, from] of [
    ["old", "/tmp/old/Exo.app"],
    ["new", "/tmp/new/Exo.app"],
    ["back", "/tmp/old/Exo.app"],
  ]) {
    install(from);
    sh(`xattr -cr ${APP}`);
    open("--env EXO_DEMO_MODE=true");
    await wait(10_000);
    say(`${name} ${versionOf()}, runs:`, running().length > 0);
    screen(`step-${name}`);
    await quit();
  }
});
await part("the steps from the release page", async () => {
  await steps("published", "/tmp/new/Exo.app");
  open("--env EXO_DEMO_MODE=true");
  await wait(10_000);
  say("sample mail, runs:", running().length > 0);
  screen("sample-mail");
  await quit();
});

await part("the command first, then a double click", () =>
  commandFirst("published", "/tmp/new/Exo.app"),
);

say("done");
process.exit(0);
