import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { AgentConfig } from "./types";

export const DEFAULT_CONFIG: AgentConfig = {
  serverUrl: process.env.PRINTIVA_SERVER_URL || process.env.NEXT_PUBLIC_APP_URL || "https://www.printiva.co.in",
  agentId: null,
  shopId: null,
  shopName: null,
  agentToken: null,
  agentName: `Windows Agent (${os.hostname() || "Local"})`,
  selectedPrinter: null,
  version: "1.8.43",
  pollIntervalMs: 1000,
  heartbeatIntervalMs: 45000,
  enableSeparatorPage: true,
  disabledPrinters: [],
  printerColorOverrides: {},
};

export function getConfigDirectory(): string {
  if (process.env.PRINTIVA_CONFIG_DIR) {
    if (!fs.existsSync(process.env.PRINTIVA_CONFIG_DIR)) {
      try {
        fs.mkdirSync(process.env.PRINTIVA_CONFIG_DIR, { recursive: true });
      } catch {}
    }
    return process.env.PRINTIVA_CONFIG_DIR;
  }
  const appData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local") || path.join(os.homedir(), ".printiva");
  const dir = path.join(appData, "PrintivaAgent");
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  } catch {
    const tmpDir = path.join(os.tmpdir(), "PrintivaAgent");
    if (!fs.existsSync(tmpDir)) {
      try {
        fs.mkdirSync(tmpDir, { recursive: true });
      } catch {}
    }
    return tmpDir;
  }
}

export function getConfigFilePath(): string {
  return path.join(getConfigDirectory(), "config.json");
}

export function getDocumentCacheDirectory(): string {
  const dir = path.join(getConfigDirectory(), "document_cache");
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  } catch {
    const tmpDir = path.join(os.tmpdir(), "PrintivaAgent", "document_cache");
    if (!fs.existsSync(tmpDir)) {
      try {
        fs.mkdirSync(tmpDir, { recursive: true });
      } catch {}
    }
    return tmpDir;
  }
}

let cacheCleanInFlight = false;

export async function cleanDocumentCacheAsync(
  maxAgeMs = 48 * 3600 * 1000, // 48 hours TTL
  maxTotalBytes = 2 * 1024 * 1024 * 1024, // 2 GB max cache size
): Promise<void> {
  if (cacheCleanInFlight) return;
  cacheCleanInFlight = true;
  try {
    const fsp = fs.promises;
    if (!fsp?.readdir || !fsp?.stat) return;
    const dir = getDocumentCacheDirectory();
    const files = await fsp.readdir(dir);
    const now = Date.now();
    const statsList: Array<{ filePath: string; mtimeMs: number; size: number }> = [];

    let totalSize = 0;
    for (const file of files) {
      try {
        const filePath = path.join(dir, file);
        const stat = await fsp.stat(filePath);
        if (!stat.isFile()) continue;

        if (now - stat.mtimeMs > maxAgeMs) {
          await fsp.unlink(filePath).catch(() => {});
          continue;
        }

        statsList.push({ filePath, mtimeMs: stat.mtimeMs, size: stat.size });
        totalSize += stat.size;
      } catch {
        // ignore
      }
    }

    if (totalSize > maxTotalBytes) {
      statsList.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of statsList) {
        if (totalSize <= maxTotalBytes) break;
        try {
          await fsp.unlink(item.filePath);
          totalSize -= item.size;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  } finally {
    cacheCleanInFlight = false;
  }
}

export function cleanDocumentCache(
  maxAgeMs = 48 * 3600 * 1000, // 48 hours TTL
  maxTotalBytes = 2 * 1024 * 1024 * 1024, // 2 GB max cache size
): void {
  void cleanDocumentCacheAsync(maxAgeMs, maxTotalBytes);
}

function parseConfigContents(raw: string): AgentConfig | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    let serverUrl = process.env.PRINTIVA_SERVER_URL || parsed.serverUrl || DEFAULT_CONFIG.serverUrl;
    if (serverUrl === "https://printiva.co.in") {
      serverUrl = "https://www.printiva.co.in";
    }

    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      serverUrl,
      version: DEFAULT_CONFIG.version,
      pollIntervalMs: parsed.pollIntervalMs ? Math.max(1000, Math.min(parsed.pollIntervalMs, 5000)) : 2000,
      heartbeatIntervalMs: parsed.heartbeatIntervalMs ? Math.max(10000, Math.min(parsed.heartbeatIntervalMs, 60000)) : 45000,
      enableSeparatorPage: parsed.enableSeparatorPage !== undefined ? Boolean(parsed.enableSeparatorPage) : true,
      disabledPrinters: Array.isArray(parsed.disabledPrinters) ? parsed.disabledPrinters : [],
      printerColorOverrides: parsed.printerColorOverrides && typeof parsed.printerColorOverrides === "object" ? parsed.printerColorOverrides : {},
    };
  } catch {
    return null;
  }
}

export function loadConfig(): AgentConfig {
  const filePath = getConfigFilePath();
  const backupPath = `${filePath}.bak`;
  for (const candidate of [filePath, backupPath]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = parseConfigContents(fs.readFileSync(candidate, "utf8"));
      if (parsed) return parsed;
    } catch {
      // try backup candidate
    }
  }
  return { ...DEFAULT_CONFIG };
}

export function saveConfig(update: Partial<AgentConfig>): AgentConfig {
  const current = loadConfig();
  const updated: AgentConfig = { ...current, ...update };
  const filePath = getConfigFilePath();
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  const backupPath = `${filePath}.bak`;
  const serialized = JSON.stringify(updated, null, 2);

  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    try {
      fs.writeFileSync(backupPath, serialized, { encoding: "utf8", mode: 0o600 });
    } catch {
      // non-fatal backup write failure
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    console.error("Failed to save agent config:", err);
  }

  return updated;
}

export function clearConfig(): AgentConfig {
  const current = loadConfig();
  const reset: AgentConfig = {
    ...DEFAULT_CONFIG,
    serverUrl: current.serverUrl,
    agentName: current.agentName,
    selectedPrinter: current.selectedPrinter,
  };
  saveConfig(reset);
  return reset;
}

export function isConfigPaired(config: AgentConfig): boolean {
  return Boolean(config.agentId && config.shopId && config.agentToken);
}
