// Temporary: tries the packaged app on a real Mac and prints what happens. Removed again before the release.
import { _electron, chromium } from "@playwright/test";
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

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
const running = () => sh(`pgrep -f ${APP}/Contents/MacOS/Exo || true`).split("\n").filter(Boolean);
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
const open = (extra = "") => sh(`open ${extra.includes("--env") ? extra : ""} ${APP} ${extra.includes("--args") ? extra : ""}`);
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
const built = `${process.cwd()}/${sh("ls -d release/mac*/Exo.app")}`;
// What is published only runs on the newer Macs
const isIntel = process.arch === "x64";

await part("look", async () => {
  const app = await _electron.launch({
    executablePath: `${built}/Contents/MacOS/Exo`,
    env: { ...process.env, EXO_DEMO_MODE: "true", TEST_WORKER_INDEX: "7" },
  });
  const page = await app.firstWindow();
  await page.locator(".inbox-row").first().waitFor({ timeout: 20_000 });
  const id = await app.evaluate(({ app, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setBounds({ x: 40, y: 40, width: 1440, height: 860 });
    // Sample mail stays hidden on purpose, so that tests don't get in the way
    window.show();
    app.focus({ steal: true });
    window.focus();
    return window.getMediaSourceId().split(":")[1];
  });
  await wait(2500);
  screen("screen-light");
  sh(`rm -f /tmp/w.png; screencapture -x -o -l ${id} /tmp/w.png`);
  if (fs.existsSync("/tmp/w.png")) picture("window-light", "/tmp/w.png");
  await page.screenshot({ path: "/tmp/page.png" });
  picture("page-light", "/tmp/page.png");
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = "dark"; });
  await wait(1000);
  sh(`rm -f /tmp/w.png; screencapture -x -o -l ${id} /tmp/w.png`);
  if (fs.existsSync("/tmp/w.png")) picture("window-dark", "/tmp/w.png");
  await page.getByRole("button", { name: "Menu" }).click();
  await wait(400);
  sh(`rm -f /tmp/w.png; screencapture -x -o -l ${id} /tmp/w.png`);
  if (fs.existsSync("/tmp/w.png")) picture("window-menu", "/tmp/w.png");
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await wait(1000);
  sh(`rm -f /tmp/w.png; screencapture -x -o -l ${id} /tmp/w.png`);
  if (fs.existsSync("/tmp/w.png")) picture("window-settings", "/tmp/w.png");
  await app.close();
});

await part("close the window, open it from the Dock, quit", async () => {
  const app = await _electron.launch({
    executablePath: `${built}/Contents/MacOS/Exo`,
    env: { ...process.env, EXO_DEMO_MODE: "true", TEST_WORKER_INDEX: "9" },
  });
  const page = await app.firstWindow();
  await page.locator(".inbox-row").first().waitFor({ timeout: 20_000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await wait(1500);
  const next = app.waitForEvent("window", { timeout: 15_000 });
  say("open:", sh(`open ${built}`));
  const again = await next;
  await again.locator(".inbox-row").first().waitFor({ timeout: 20_000 });
  say("opened again, rows:", await again.locator(".inbox-row").count());
  const start = Date.now();
  const gone = new Promise((resolve) => app.process().on("exit", resolve));
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  await Promise.race([gone, wait(15_000)]);
  say("quit took", Date.now() - start, "ms");
});

const pressDownload = async (name, from, patch) => {
  sh(`rm -rf /tmp/self; mkdir /tmp/self; ditto "${from}" /tmp/self/Exo.app; xattr -cr /tmp/self/Exo.app`);
  if (patch) say("patch:", sh(patch, 120_000));
  const app = await _electron.launch({
    executablePath: "/tmp/self/Exo.app/Contents/MacOS/Exo",
    env: { ...process.env, EXO_DEMO_MODE: "true", TEST_WORKER_INDEX: "8" },
  });
  const page = await app.firstWindow();
  await page.locator(".inbox-row, [data-thread-id]").first().waitFor({ timeout: 30_000 });
  const story = await page.evaluate(async () => {
    const out = [];
    const start = Date.now();
    const note = (text) => out.push(`${((Date.now() - start) / 1000).toFixed(1)}s ${text}`);
    let before = "";
    window.api.updates.onStatusChanged((status) => {
      if (status.state === "downloading" && before === "downloading") return;
      before = status.state;
      note(JSON.stringify(status).slice(0, 400));
    });
    note(`version ${JSON.stringify(await window.api.updates.getVersion())}`);
    note(`check: ${JSON.stringify(await window.api.updates.check())}`);
    const download = window.api.updates
      .download()
      .then((answer) => note(`download: ${JSON.stringify(answer).slice(0, 500)}`));
    await Promise.race([download, new Promise((resolve) => setTimeout(resolve, 180_000))]);
    await new Promise((resolve) => setTimeout(resolve, 5000));
    note(`status: ${JSON.stringify(await window.api.updates.getStatus()).slice(0, 400)}`);
    return out;
  });
  for (const line of story) say(line);
  await page.screenshot({ path: "/tmp/page.png" });
  picture(`${name}-page`, "/tmp/page.png");
  await wait(5000);
  screen(`${name}-screen`);
  say("browser:", sh("pgrep -l Safari || true"));
  let isGone = false;
  app.process().on("exit", () => (isGone = true));
  await page.evaluate(() => window.api.updates.install()).catch(() => {});
  await wait(15_000);
  say("restart to update: the app has", isGone ? "quit" : "NOT quit");
  say("version on disk:", sh("defaults read /tmp/self/Exo.app/Contents/Info CFBundleShortVersionString"));
  if (!isGone) await app.close().catch(() => {});
};
await part("Download in this version", () => pressDownload("download-new", built));

if (!isIntel) await part("Download in the real 0.15.4", async () => {
  const url = "https://github.com/drebaglioni/mail-app/releases/download/v0.15.4/exo-0.15.4-arm64-mac.dmg";
  say(sh(`curl -sSL -o /tmp/old.dmg ${url} && ls -l /tmp/old.dmg`, 180_000));
  sh("hdiutil attach -nobrowse -mountpoint /tmp/old /tmp/old.dmg", 120_000);
  // Says it is 0.15.3, so that it finds 0.15.4 as an update
  const asar = "/tmp/self/Exo.app/Contents/Resources/app.asar";
  const patch = `perl -pi -e 's/"version": "0\\.15\\.4"/"version": "0.15.3"/' ${asar} && grep -a -c '"version": "0.15.3"' ${asar}`;
  await pressDownload("download-old", "/tmp/old/Exo.app", patch);
});

await part("what macOS says the first time", async () => {
  sh("hdiutil attach -nobrowse -mountpoint /tmp/new release/*.dmg", 120_000);
  say(sh("ls /tmp/new"));
  install("/tmp/new/Exo.app");
  say(sh(`codesign -dv --verbose=4 ${APP}`));
  say(sh(`codesign --verify --deep --strict --verbose=2 ${APP}`));
  say(sh(`spctl --assess --type execute -vv ${APP}`));
  say("open:", open());
  await wait(8000);
  say("runs:", running().length > 0);
  screen("first-open");
  sh("killall CoreServicesUIAgent");
  for (const pid of running()) sh(`kill -9 ${pid}`);

  // Signed by nobody in particular, but complete
  sh(`xattr -cr ${APP}`);
  const entitlements = "build/entitlements.mac.plist";
  say("sign:", sh(`codesign --force --deep --options runtime --entitlements ${entitlements} -s - ${APP}`, 120_000));
  say(sh(`codesign --verify --deep --strict --verbose=2 ${APP}`));
  sh(`rm -rf /tmp/signed; mkdir /tmp/signed; ditto ${APP} /tmp/signed/Exo.app`);
  install("/tmp/signed/Exo.app");
  say(sh(`spctl --assess --type execute -vv ${APP}`));
  say("open:", open());
  await wait(8000);
  say("runs:", running().length > 0);
  screen("first-open-signed-by-nobody");
  sh("killall CoreServicesUIAgent");
  for (const pid of running()) sh(`kill -9 ${pid}`);
  sh(`xattr -cr ${APP}`);
  open("--env EXO_DEMO_MODE=true");
  await wait(8000);
  say("signed by nobody, mark removed, runs:", running().length > 0);
  await quit();
});

if (!isIntel) await part("from the real 0.15.4 to this one", async () => {
  install("/tmp/old/Exo.app");
  sh(`xattr -cr ${APP}`);
  open("--env EXO_DEMO_MODE=true");
  await wait(10_000);
  say("0.15.4 runs:", running().length > 0);
  screen("old");
  await quit();
  install("/tmp/new/Exo.app");
  sh(`xattr -cr ${APP}`);
  open("--env EXO_DEMO_MODE=true");
  await wait(10_000);
  say("new one runs:", running().length > 0);
  screen("new-over-old");
  await quit();
});

await part("finding Codex when opened from the Finder", async () => {
  const ask = async (label) => {
    sh(`open ${APP} --args --remote-debugging-port=9333`);
    const answer = await inWindow(async (page) => {
      const problem = await page.evaluate(async () => (await window.api.settings.aiProblem()).data);
      const plan = await page.evaluate(async () => (await window.api.settings.codexAuthStatus()).data);
      return JSON.stringify({ problem, plan });
    });
    say(`${label}:`, answer);
    await quit();
  };
  if (isIntel) sh("sudo mkdir -p /opt/homebrew && sudo chown $(whoami) /opt/homebrew");
  await ask("not installed");
  say(sh("npm i -g --prefix /opt/homebrew @openai/codex@0.150.0 | tail -2", 120_000));
  say(sh("/opt/homebrew/bin/codex --version"));
  await ask("too old");
  say("codex update:", sh("npm_config_prefix=/opt/homebrew /opt/homebrew/bin/codex update", 150_000).slice(-900));
  say(sh("/opt/homebrew/bin/codex --version"));
  await ask("after codex update");
});

say("done");
process.exit(0);
