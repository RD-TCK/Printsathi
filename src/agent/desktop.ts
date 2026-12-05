import { app, BrowserWindow, Menu, Tray, dialog, nativeImage, shell, powerSaveBlocker } from "electron";
import { agentDaemon } from "./daemon";
import { AgentWebServer } from "./ui";
import { logger } from "./logger";
import { DEFAULT_CONFIG } from "./config";

// Prevent Windows Chromium GPU shader disk cache errors and access-denied locks
app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");

const isDev = !app.isPackaged || Boolean(process.env.npm_lifecycle_event?.includes("dev"));
if (!isDev) {
  const gotTheLock = app.requestSingleInstanceLock();
  if (!gotTheLock) {
    app.quit();
    process.exit(0);
  }
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let webServer: AgentWebServer | null = null;
let dashboardUrl = "";
let isQuitting = false;

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

async function startDesktopAgent() {
  await app.whenReady();
  app.setAppUserModelId("com.printiva.agent");

  // Prevent Windows from suspending the background agent when idle
  try {
    powerSaveBlocker.start("prevent-app-suspension");
  } catch (psbErr) {
    logger.debug("Could not start powerSaveBlocker:", { error: String(psbErr) });
  }

  // Register with Windows to automatically start on boot
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({
        openAtLogin: true,
        args: ["--hidden"],
      });
    } catch (startupErr) {
      logger.debug("Could not set login item settings:", { error: String(startupErr) });
    }
  }

  let conflictErrorMessage: string | null = null;
  try {
    await agentDaemon.start();
    webServer = new AgentWebServer(4321);
    const port = await webServer.start();
    dashboardUrl = `http://127.0.0.1:${port}`;
  } catch (error) {
    conflictErrorMessage = error instanceof Error ? error.message : String(error);
    logger.warn("Primary port 4321 busy or daemon already started, searching available dashboard port:", {
      error: conflictErrorMessage,
    });
    for (let port = 4321; port <= 4330; port += 1) {
      try {
        const url = `http://127.0.0.1:${port}`;
        const response = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(1000) });
        const status = await response.json();
        if (typeof status.isPaired === "boolean" && Array.isArray(status.printers)) {
          dashboardUrl = url;
          break;
        }
      } catch {
        /* Try the next dashboard port. */
      }
    }
    if (!dashboardUrl) {
      try {
        webServer = new AgentWebServer(0);
        const port = await webServer.start();
        if (port > 0) {
          dashboardUrl = `http://127.0.0.1:${port}`;
        }
      } catch {
        // Handled below with an inline fallback screen instead of failing loadURL with ERR_CONNECTION_REFUSED
      }
    }
  }

  if (!dashboardUrl) {
    const safeReason = (conflictErrorMessage || "Could not bind local dashboard port 4321.")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    dashboardUrl = `data:text/html;charset=utf-8,${encodeURIComponent(
      `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;padding:40px;background:#f8fafc;color:#0f172a;">
        <h2 style="margin:0 0 10px;">Printiva Desktop Agent Already Running</h2>
        <p style="color:#475569;line-height:1.6;">${safeReason}</p>
        <p style="color:#475569;line-height:1.6;">Right-click the existing <b>Printiva Desktop Agent</b> icon in your Windows system tray and choose <b>Quit</b> (or stop the background Printiva service), then relaunch.</p>
      </body></html>`,
    )}`;
  }

  createTray();
  createWindow();

  const isLaunchedHidden = () =>
    process.argv.includes("--hidden") ||
    Boolean((app.getLoginItemSettings() as { wasOpenedAsHidden?: boolean }).wasOpenedAsHidden);

  const launchHidden = isLaunchedHidden();
  if (!launchHidden) {
    mainWindow?.show();
  }

  setupAutoUpdater();

  app.on("activate", () => {
    if (!mainWindow) createWindow();
    else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

import fs from "node:fs";
import path from "node:path";

function getAssetIconPath(filename: string): string | null {
  const possiblePaths = [
    path.join(__dirname, "..", "..", "assets", filename),
    path.join(__dirname, "..", "assets", filename),
    path.join(process.cwd(), "assets", filename),
    path.join(process.cwd(), "dist", "assets", filename),
  ];
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function createWindow() {
  const iconPath = getAssetIconPath("icon-256.png");
  const appIcon = iconPath ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 860,
    minWidth: 800,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    title: `Printiva Desktop Agent v${DEFAULT_CONFIG.version}`,
    icon: appIcon,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http:") || url.startsWith("https:")) {
      if (!url.includes("127.0.0.1") && !url.includes("localhost")) {
        void shell.openExternal(url);
        return { action: "deny" };
      }
    }
    return { action: "allow" };
  });

  const loadDashboardWithRetry = (attempt: number) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    void mainWindow.loadURL(dashboardUrl).catch((err) => {
      logger.warn(`Initial agent loadURL failed (attempt ${attempt}), retrying:`, { error: String(err) });
      if (attempt < 4) {
        setTimeout(() => loadDashboardWithRetry(attempt + 1), 800 * attempt);
      }
    });
  };
  loadDashboardWithRetry(1);
  const isLaunchedHiddenNow = () =>
    process.argv.includes("--hidden") ||
    Boolean((app.getLoginItemSettings() as { wasOpenedAsHidden?: boolean }).wasOpenedAsHidden);

  mainWindow.once("ready-to-show", () => {
    if (!isLaunchedHiddenNow()) {
      mainWindow?.show();
      mainWindow?.focus();
    }
  });
  setTimeout(() => {
    if (!isLaunchedHiddenNow() && mainWindow && !mainWindow.isVisible()) {
      mainWindow.show();
      mainWindow.focus();
    }
  }, 1200);
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

function createTray() {
  const trayIconPath = getAssetIconPath("icon-32.png") || getAssetIconPath("icon-256.png");
  const trayIcon = trayIconPath ? nativeImage.createFromPath(trayIconPath) : nativeImage.createEmpty();

  tray = new Tray(trayIcon);
  tray.setToolTip(`Printiva Desktop Agent v${DEFAULT_CONFIG.version}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Printiva", click: () => mainWindow?.show() },
      {
        label: "Shop Dashboard (Web)",
        click: () =>
          void shell.openExternal(`${agentDaemon.getStatus().serverUrl || "https://printiva.co.in"}/shop/dashboard`),
      },
      { type: "separator" },
      { label: "Quit", click: () => quitDesktopAgent() },
    ]),
  );
  tray.on("double-click", () => mainWindow?.show());
}

function setupAutoUpdater() {
  if (!app.isPackaged) {
    agentDaemon.setUpdateStatus?.({ status: "idle", message: "Auto-updates active in packaged builds." });
    return;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { autoUpdater } = require("electron-updater") as typeof import("electron-updater");
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    let promptedVersion: string | null = null;
    let idleCheckTimer: NodeJS.Timeout | null = null;

    const triggerInstall = async () => {
      if (!agentDaemon.isIdleForUpdate()) return false;
      if (idleCheckTimer) {
        clearInterval(idleCheckTimer);
        idleCheckTimer = null;
      }
      isQuitting = true;
      agentDaemon.stop();
      webServer?.stop();
      autoUpdater.quitAndInstall(false, true);
      return true;
    };

    agentDaemon.setInstallUpdateHandler?.(() => triggerInstall());

    const promptWhenIdle = (version: string) => {
      if (promptedVersion === version) return;
      const attemptPrompt = async () => {
        if (promptedVersion === version) {
          if (idleCheckTimer) {
            clearInterval(idleCheckTimer);
            idleCheckTimer = null;
          }
          return;
        }
        if (!agentDaemon.isIdleForUpdate()) return;
        if (idleCheckTimer) {
          clearInterval(idleCheckTimer);
          idleCheckTimer = null;
        }
        promptedVersion = version;
        const msgOpts: Electron.MessageBoxOptions = {
          type: "info",
          title: "Printiva Update Ready",
          message: `Printiva Desktop Agent v${version} has been downloaded.`,
          detail: "All printers are currently idle. Restart now to apply the update safely?",
          buttons: ["Restart & Update", "Later"],
          defaultId: 0,
          cancelId: 1,
        };
        const result = mainWindow
          ? await dialog.showMessageBox(mainWindow, msgOpts)
          : await dialog.showMessageBox(msgOpts);
        if (result.response === 0) {
          await triggerInstall();
        }
      };

      void attemptPrompt();
      if (!idleCheckTimer && promptedVersion !== version) {
        idleCheckTimer = setInterval(() => {
          void attemptPrompt();
        }, 15000);
      }
    };

    autoUpdater.on("checking-for-update", () => {
      agentDaemon.setUpdateStatus?.({
        status: "checking",
        checkedAt: new Date().toISOString(),
        message: "Checking for updates...",
      });
    });

    autoUpdater.on("update-available", (info) => {
      agentDaemon.setUpdateStatus?.({
        status: "available",
        version: info.version,
        checkedAt: new Date().toISOString(),
        message: `Downloading v${info.version}...`,
      });
    });

    autoUpdater.on("update-not-available", () => {
      agentDaemon.setUpdateStatus?.({
        status: "idle",
        checkedAt: new Date().toISOString(),
        message: "Up to date",
      });
    });

    autoUpdater.on("download-progress", (progress) => {
      agentDaemon.setUpdateStatus?.({
        status: "downloading",
        percent: Math.round(progress.percent || 0),
        message: `Downloading update (${Math.round(progress.percent || 0)}%)...`,
      });
    });

    autoUpdater.on("error", (err) => {
      logger.warn("Auto-updater check failed:", { error: err instanceof Error ? err.message : String(err) });
      agentDaemon.setUpdateStatus?.({
        status: "error",
        checkedAt: new Date().toISOString(),
        message: "Update check unavailable offline",
      });
    });

    autoUpdater.on("update-downloaded", (info) => {
      logger.info(`Printiva Agent v${info.version} downloaded and ready to install when idle.`);
      agentDaemon.setUpdateStatus?.({
        status: "downloaded",
        version: info.version,
        percent: 100,
        checkedAt: new Date().toISOString(),
        message: `Update v${info.version} ready to install`,
      });
      promptWhenIdle(info.version);
    });

    const runCheck = () => {
      autoUpdater.checkForUpdates().catch((err) => {
        logger.debug("Scheduled update check skipped:", { error: err instanceof Error ? err.message : String(err) });
      });
    };

    setTimeout(runCheck, 10000);
    setInterval(runCheck, 4 * 60 * 60 * 1000);
  } catch (err) {
    logger.warn("Failed to initialize electron-updater:", { error: String(err) });
  }
}

function quitDesktopAgent() {
  isQuitting = true;
  agentDaemon.stop();
  webServer?.stop();
  tray?.destroy();
  app.quit();
}

app.on("window-all-closed", () => {
  // Keep the agent alive in the Windows tray after the window is closed.
});

app.on("before-quit", () => {
  agentDaemon.stop();
  webServer?.stop();
});

startDesktopAgent().catch((error) => {
  logger.error("Fatal desktop agent startup error:", {
    error: error instanceof Error ? error.message : String(error),
  });
  app.quit();
});
