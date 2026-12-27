import {
  BrowserWindow,
  shell,
  nativeTheme,
  app,
  type BrowserWindowConstructorOptions,
} from "electron";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { is } from "@electron-toolkit/utils";
import { getConfig, windowButtonPosition } from "./ipc/settings.ipc";

// __dirname is undefined in ESM. After the @anthropic-ai/claude-agent-sdk
// 0.3.x upgrade, electron-vite emits the main bundle as ESM, so we resolve
// the directory portably from import.meta.url.
const __dirname = dirname(fileURLToPath(import.meta.url));

export function getIconPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, "icon.png");
  }
  return join(__dirname, "../../resources/icon.png");
}

let mainWindow: BrowserWindow | null = null;

// Check if running in test/headless mode
const isTestMode = process.env.NODE_ENV === "test" || process.env.EXO_HEADLESS === "true";

// The color comes from the saved theme, to prevent a flash on launch. It must
// match --exo-bg-app in src/renderer/styles/index.css, and --bg in
// src/renderer/inbox/theme.css for the new look.
function getLookOptions(): Pick<
  BrowserWindowConstructorOptions,
  "backgroundColor" | "trafficLightPosition"
> {
  try {
    const config = getConfig();
    const theme = config.theme || "system";
    const isDark = theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);
    const [light, dark] =
      config.inboxDesign === "classic" ? ["#f3eee6", "#030303"] : ["#ffffff", "#1b1b1b"];
    return {
      backgroundColor: isDark ? dark : light,
      trafficLightPosition: windowButtonPosition(config),
    };
  } catch {
    return { backgroundColor: "#ffffff" };
  }
}

export function createWindow(): BrowserWindow {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: "hiddenInset",
    ...getLookOptions(),
    // On macOS, keep the bundle icon for Dock/Cmd+Tab instead of overriding it at runtime.
    ...(process.platform !== "darwin" ? { icon: getIconPath() } : {}),
    // Prevent Chromium from throttling timers in hidden windows during tests.
    // Without this, setTimeout-based logic (e.g. undo-send toast auto-dismiss)
    // gets frozen indefinitely when the window is never shown.
    ...(isTestMode && { backgroundThrottling: false }),
    webPreferences: {
      preload: join(__dirname, "../preload/index.mjs"),
      sandbox: false, // ESM preload requires sandbox disabled
      contextIsolation: true,
      nodeIntegration: false,
      // Allow loading external images in emails
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.on("ready-to-show", () => {
    // Don't show window in test/headless mode
    if (!isTestMode) {
      mainWindow?.show();
    }
  });

  // Intercept keyboard shortcuts before they reach the page.
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;

    // Cmd/Ctrl+F → open find bar
    const isFindModifier = process.platform === "darwin" ? input.meta : input.control;
    if (input.key === "f" && isFindModifier) {
      event.preventDefault();
      mainWindow?.webContents.send("find:open");
      return;
    }

    // Enter cycling is handled in the renderer (FindBar.tsx window-level
    // keydown listener) — before-input-event doesn't reliably fire for all
    // input methods (e.g. CDP key injection).
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(?:https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Anything else, like a file dropped on the window, would take the app's place
  mainWindow.webContents.on("will-navigate", (event) => {
    if (event.url !== mainWindow?.webContents.getURL()) event.preventDefault();
  });

  // HMR for renderer base on electron-vite cli
  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }

  return mainWindow;
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}
