import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { discoverWindowsPrinters, isPhysicalPrinter } from "./printer-discovery";
import { PDFDocument } from "pdf-lib";
import type { ClaimedJob, DiscoveredPrinter } from "./types";
import { logger } from "./logger";
import { getQueueSnapshotViaBridge, wakePrinterViaBridge } from "./win32-spooler";

const execFileAsync = promisify(execFile);

import { getConfigDirectory } from "./config";

function rendererPath(): string {
  const unpackedAgentExe = path
    .join(__dirname, "SumatraPDF.exe")
    .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
  if (fs.existsSync(unpackedAgentExe)) {
    return unpackedAgentExe;
  }

  const localAgentExe = path.join(__dirname, "SumatraPDF.exe");
  if (fs.existsSync(localAgentExe)) {
    return localAgentExe;
  }

  try {
    const bundled = path
      .join(path.dirname(require.resolve("pdf-to-printer")), "SumatraPDF-3.4.6-32.exe")
      .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
    if (fs.existsSync(bundled)) {
      return bundled;
    }
  } catch {
    // pdf-to-printer binary may be excluded when dist/agent/SumatraPDF.exe is unpacked directly
  }

  // Use permanent bin directory in AppData (avoids %TEMP% dropper flags from antivirus scanners)
  const binDir = path.join(getConfigDirectory(), "bin");
  const permanentExe = path.join(binDir, "SumatraPDF.exe");

  if (fs.existsSync(permanentExe)) {
    return permanentExe;
  }

  if ((process as NodeJS.Process & { pkg?: unknown }).pkg) {
    try {
      if (!fs.existsSync(binDir)) {
        fs.mkdirSync(binDir, { recursive: true });
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const expectedBuffer = Buffer.from(require("./renderer-data.json").base64, "base64");
      if (!fs.existsSync(permanentExe) || fs.statSync(permanentExe).size !== expectedBuffer.length) {
        fs.writeFileSync(permanentExe, expectedBuffer);
      }
      return permanentExe;
    } catch {
      // ignore optional fallback
    }
  }

  return permanentExe;
}

export function checkPrintBackend(): { bytes: number; sha256: string } {
  const executable = rendererPath();
  const bytes = fs.readFileSync(executable);
  if (bytes.length < 1024 || bytes.toString("ascii", 0, 2) !== "MZ") {
    throw new Error("Bundled PDF renderer is not a valid Windows executable.");
  }
  return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export interface PrintExecutionResult {
  success: boolean;
  status: "PRINT_SUBMITTED" | "PRINT_FAILED";
  printerName: string;
  pagesSubmitted: number;
  errorMessage?: string;
  duplexModeUsed?: "hardware" | "manual_odd" | "manual_even" | "simplex";
  failedItems?: Array<{ jobId: string; errorMessage: string }>;
}

function runPowerShellInline(script: string, timeoutMs = 5000): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `& { ${script} }`],
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve("");
        } else {
          resolve(stdout ? stdout.toString() : "");
        }
      },
    );
  });
}

const lastPrinterWakeupTime = new Map<string, number>();

export async function wakeWindowsPrinter(printerName: string, force = false): Promise<boolean> {
  const isWindows = process.platform === "win32" || os.platform() === "win32";
  if (!isWindows || process.env.NODE_ENV === "test") return true;

  const key = printerName.toLowerCase();
  const now = Date.now();
  const lastWake = lastPrinterWakeupTime.get(key) || 0;
  // If invoked within 45 seconds and not forced, printer is already active/warm
  if (!force && now - lastWake < 45000) {
    return true;
  }
  lastPrinterWakeupTime.set(key, now);

  try {
    // Fast Path: resume queue & clear WorkOffline via resident Win32 spooler bridge
    const bridgeResult = await wakePrinterViaBridge(printerName);
    if (bridgeResult) {
      if (bridgeResult.includes("WOKE")) {
        logger.info(`Wake-up signal sent to printer "${printerName}": reset WorkOffline and unpaused spooler queue.`);
      }
      return bridgeResult.includes("WOKE") || bridgeResult.includes("READY");
    }

    const escaped = printerName.replace(/'/g, "''");
    const script = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$pName = '${escaped}'
$p = Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $pName -or $_.DeviceID -eq $pName } | Select-Object -First 1
$woke = $false
if ($p) {
  if ($p.WorkOffline) {
    Set-CimInstance -InputObject $p -Property @{ WorkOffline = $false } -ErrorAction SilentlyContinue | Out-Null
    $woke = $true
  }
  if ($p.PrinterStatus -eq 1 -or $p.PrinterState -band 1) {
    Invoke-CimMethod -InputObject $p -MethodName Resume -ErrorAction SilentlyContinue | Out-Null
    $woke = $true
  }
}
Get-PrintJob -PrinterName $pName -ErrorAction SilentlyContinue | Where-Object { $_.JobStatus -like "*Paused*" } | Resume-PrintJob -ErrorAction SilentlyContinue | Out-Null
if (-not $p) { "MISSING" } elseif ($woke) { "WOKE" } else { "READY" }
`;
    const res = await runPowerShellInline(script, 4000);
    const trimmed = res.trim();
    if (trimmed.includes("WOKE")) {
      logger.info(`Wake-up signal sent to printer "${printerName}": reset WorkOffline and unpaused spooler queue.`);
    }
    return trimmed.includes("WOKE") || trimmed.includes("READY");
  } catch (err) {
    logger.warn(`Could not send wake signal to printer "${printerName}": ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function proactiveWarmupPrinter(printerName: string): Promise<boolean> {
  logger.info(`🔥 Proactive printer warmup initiated for "${printerName}" so fuser is hot when order is approved.`);
  return wakeWindowsPrinter(printerName, false);
}

const inFlightWakeups = new Map<string, Promise<boolean>>();

/**
 * Optimistically triggers printer wake-up in the background without blocking the print stream.
 * Uses single-flight deduplication to prevent multiple concurrent PowerShell processes.
 */
export function wakeWindowsPrinterOptimistic(printerName: string): void {
  const isWindows = process.platform === "win32" || os.platform() === "win32";
  if (!isWindows || process.env.NODE_ENV === "test") return;

  const key = printerName.toLowerCase();
  if (inFlightWakeups.has(key)) return;

  const promise = wakeWindowsPrinter(printerName, false)
    .catch((err) => {
      logger.warn(`Background wake notice for "${printerName}":`, {
        err: err instanceof Error ? err.message : String(err),
      });
      return false;
    })
    .finally(() => {
      inFlightWakeups.delete(key);
    });

  inFlightWakeups.set(key, promise);
}

const printerSpoolQueues = new Map<string, Promise<void>>();

let activeBatchPdfBuilds = 0;
const batchPdfBuildWaiters: Array<() => void> = [];

function getMaxConcurrentBatchPdfBuilds(): number {
  const cpuCount = os.cpus()?.length || 2;
  const totalMemGb = os.totalmem() / (1024 * 1024 * 1024);
  if (cpuCount <= 4 || totalMemGb < 6) {
    return 2;
  }
  return 4;
}

async function withBatchPdfBuildSlot<T>(task: () => Promise<T>): Promise<T> {
  const limit = getMaxConcurrentBatchPdfBuilds();
  if (activeBatchPdfBuilds >= limit) {
    await new Promise<void>((resolve) => {
      batchPdfBuildWaiters.push(resolve);
    });
  }
  activeBatchPdfBuilds += 1;
  try {
    return await task();
  } finally {
    activeBatchPdfBuilds -= 1;
    const next = batchPdfBuildWaiters.shift();
    if (next) next();
  }
}

/**
 * Serializes physical print submissions to the same printer to protect
 * consumer GDI/PCL printer drivers from concurrent port lockups (RPC_S_SERVER_TOO_BUSY).
 * Different physical printers can spool simultaneously in parallel.
 */
export async function submitToPrinterSerialized<T>(
  printerName: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = printerName.toLowerCase();
  const previous = printerSpoolQueues.get(key) || Promise.resolve();

  let result!: T;
  const current = previous
    .catch(() => {}) // Prevent previous task failures from permanently poisoning the spool queue
    .then(async () => {
      result = await task();
    })
    .finally(() => {
      if (printerSpoolQueues.get(key) === current) {
        printerSpoolQueues.delete(key);
      }
    });

  printerSpoolQueues.set(key, current);
  await current;
  return result;
}

export function resetPrinterSpoolQueue(printerName?: string): void {
  if (printerName) {
    printerSpoolQueues.delete(printerName.toLowerCase());
  } else {
    printerSpoolQueues.clear();
  }
}

const QUEUE_COUNTS_CACHE_TTL_MS = 2000;
let cachedQueueCounts: Record<string, number> = {};
let cachedQueueErrors: Record<string, string> = {};
let lastQueueCountsFetchedAt = 0;
let inFlightQueueCounts: Promise<Record<string, number>> | null = null;

export async function getPrinterQueueCount(printerName: string, forceRefresh = false): Promise<number> {
  const isWindows = process.platform === "win32" || os.platform() === "win32";
  if (!isWindows || process.env.NODE_ENV === "test") return 0;

  try {
    const counts = await getAllPrinterQueueCounts(forceRefresh);
    return counts[printerName.trim().toLowerCase()] || 0;
  } catch {
    return 0;
  }
}

async function fetchPrinterQueueCountsSnapshot(): Promise<Record<string, number>> {
  try {
    // Fast Path: Query live Win32 EnumPrinters cJobs + Status flags via persistent bridge (<10ms)
    const bridgeSnap = await getQueueSnapshotViaBridge();
    if (bridgeSnap) {
      cachedQueueCounts = bridgeSnap.counts || {};
      cachedQueueErrors = bridgeSnap.errored || {};
      lastQueueCountsFetchedAt = Date.now();
      return { ...cachedQueueCounts };
    }

    const script = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$jobs = Get-CimInstance Win32_PrintJob -ErrorAction SilentlyContinue
if (-not $jobs) {
  $jobs = Get-WmiObject Win32_PrintJob -ErrorAction SilentlyContinue
}
if ($jobs) {
  $counts = @{}
  foreach ($j in $jobs) {
    if ($j.Name) {
      $pName = ($j.Name -replace ',\\s*\\d+$', '').Trim().ToLower()
      if ($pName) {
        if ($counts.ContainsKey($pName)) { $counts[$pName] += 1 } else { $counts[$pName] = 1 }
      }
    }
  }
  $counts | ConvertTo-Json -Compress
}
`;
    const out = (await runPowerShellInline(script, 3000)).trim();
    if (!out) {
      cachedQueueCounts = {};
      lastQueueCountsFetchedAt = Date.now();
      return {};
    }
    const parsed = JSON.parse(out) as Record<string, unknown>;
    const normalized: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        normalized[key.trim().toLowerCase()] = n;
      }
    }
    cachedQueueCounts = normalized;
    lastQueueCountsFetchedAt = Date.now();
    return { ...normalized };
  } catch {
    return { ...cachedQueueCounts };
  }
}

/**
 * Queries live Windows Spooler job counts across all installed printers in a single PowerShell call.
 * Uses a 2s cache + single-flight lock to avoid WMI storms under 50-order bursts on i3 machines.
 */
export async function getAllPrinterQueueCounts(forceRefresh = false): Promise<Record<string, number>> {
  const isWindows = process.platform === "win32" || os.platform() === "win32";
  if (!isWindows || process.env.NODE_ENV === "test") return {};

  const now = Date.now();
  if (!forceRefresh && now - lastQueueCountsFetchedAt < QUEUE_COUNTS_CACHE_TTL_MS) {
    return { ...cachedQueueCounts };
  }
  if (inFlightQueueCounts) {
    return inFlightQueueCounts;
  }

  const queryPromise = fetchPrinterQueueCountsSnapshot().finally(() => {
    if (inFlightQueueCounts === queryPromise) {
      inFlightQueueCounts = null;
    }
  });

  inFlightQueueCounts = queryPromise;
  return queryPromise;
}

interface SharedMonitorEntry {
  printerName: string;
  startedAt: number;
  deadline: number;
  resolves: Array<(result: { completed: boolean; durationMs: number; errorFlags?: string }) => void>;
}

const activeQueueMonitors = new Map<string, SharedMonitorEntry>();
let sharedMonitorTimer: NodeJS.Timeout | null = null;
let sharedMonitorPolling = false;

async function pollSharedQueueMonitors(): Promise<void> {
  if (sharedMonitorPolling || activeQueueMonitors.size === 0) return;
  sharedMonitorPolling = true;
  try {
    const counts = await getAllPrinterQueueCounts(true);
    const now = Date.now();
    for (const [key, entry] of Array.from(activeQueueMonitors.entries())) {
      const remaining = counts[key] || 0;
      const errFlags = cachedQueueErrors[key];
      if (errFlags) {
        activeQueueMonitors.delete(key);
        const durationMs = now - entry.startedAt;
        logger.warn(`Printer "${entry.printerName}" reported hardware fault (${errFlags}) while monitoring queue.`);
        for (const resolve of entry.resolves) resolve({ completed: false, durationMs, errorFlags: errFlags });
      } else if (remaining === 0) {
        activeQueueMonitors.delete(key);
        const durationMs = now - entry.startedAt;
        logger.info(
          `Printer "${entry.printerName}" queue cleared after ${Math.round(durationMs / 1000)}s. Physical pages completed.`,
        );
        for (const resolve of entry.resolves) resolve({ completed: true, durationMs });
      } else if (now >= entry.deadline) {
        activeQueueMonitors.delete(key);
        const durationMs = now - entry.startedAt;
        logger.warn(
          `Printer "${entry.printerName}" queue wait timed out after ${Math.round(durationMs / 1000)}s (${remaining} remaining). Proceeding.`,
        );
        for (const resolve of entry.resolves) resolve({ completed: false, durationMs });
      }
    }
  } catch {
    // Non-fatal; retry on next tick
  } finally {
    sharedMonitorPolling = false;
    if (activeQueueMonitors.size > 0) {
      sharedMonitorTimer = setTimeout(() => {
        void pollSharedQueueMonitors();
      }, 2200);
    } else {
      sharedMonitorTimer = null;
    }
  }
}

export async function waitForPhysicalPrintCompletion(
  printerName: string,
  timeoutMs = 90000,
): Promise<{ completed: boolean; durationMs: number; errorFlags?: string }> {
  const isWindows = process.platform === "win32" || os.platform() === "win32";
  if (!isWindows || process.env.NODE_ENV === "test") {
    return { completed: true, durationMs: 0 };
  }

  return new Promise((resolve) => {
    const key = printerName.toLowerCase();
    const now = Date.now();
    const existing = activeQueueMonitors.get(key);
    if (existing) {
      existing.deadline = Math.max(existing.deadline, now + timeoutMs);
      existing.resolves.push(resolve);
    } else {
      activeQueueMonitors.set(key, {
        printerName,
        startedAt: now,
        deadline: now + timeoutMs,
        resolves: [resolve],
      });
    }

    if (!sharedMonitorTimer && !sharedMonitorPolling) {
      // Brief initial pause to allow Windows Spooler to register the job from SumatraPDF,
      // coalescing all active printers into ONE batched PowerShell query instead of N loops.
      sharedMonitorTimer = setTimeout(() => {
        void pollSharedQueueMonitors();
      }, 1500);
    }
  });
}

export interface PrintDocumentOptions {
  /**
   * When true (default unless job.isLastJobForOrder is false), appends an empty separator page
   * (or 2 blank pages for hardware duplex) after the printed document.
   * In a multi-file user order, this is set to false for intermediate documents, and true only for the final document.
   */
  includeSeparatorPage?: boolean;
  /**
   * Pre-discovered printer object from daemon memory cache.
   * Passing this bypasses slow PowerShell WMI discovery commands (~2s).
   */
  discoveredPrinter?: DiscoveredPrinter | null;
}

export async function loadSourceAsPdfDocument(filePath: string): Promise<PDFDocument> {
  let sourceBuffer = fs.readFileSync(filePath);
  if (
    (sourceBuffer[0] === 0xff && sourceBuffer[1] === 0xd8 && sourceBuffer[2] === 0xff) ||
    (sourceBuffer[0] === 0x89 && sourceBuffer[1] === 0x50 && sourceBuffer[2] === 0x4e && sourceBuffer[3] === 0x47)
  ) {
    const imgDoc = await PDFDocument.create();
    const isPng = sourceBuffer[0] === 0x89;
    let embeddedImg;
    try {
      embeddedImg = isPng ? await imgDoc.embedPng(sourceBuffer) : await imgDoc.embedJpg(sourceBuffer);
    } catch {
      try {
        const sharp = (await import("sharp")).default;
        const normalizedJpeg = await sharp(sourceBuffer)
          .rotate()
          .toColorspace("srgb")
          .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
          .toBuffer();
        embeddedImg = await imgDoc.embedJpg(normalizedJpeg);
      } catch {
        embeddedImg = isPng ? await imgDoc.embedJpg(sourceBuffer) : await imgDoc.embedPng(sourceBuffer);
      }
    }
    const isLandscape = embeddedImg.width > embeddedImg.height * 1.15;
    const pageWidth = isLandscape ? 841.89 : 595.28;
    const pageHeight = isLandscape ? 595.28 : 841.89;
    const margin = 28.35; // ~10mm safe printable margin
    const contentW = pageWidth - margin * 2;
    const contentH = pageHeight - margin * 2;
    const scale = Math.min(contentW / embeddedImg.width, contentH / embeddedImg.height);
    const width = embeddedImg.width * scale;
    const height = embeddedImg.height * scale;
    const page = imgDoc.addPage([pageWidth, pageHeight]);
    page.drawImage(embeddedImg, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    });
    // Keep converted image PDF in memory rather than mutating cached source file on disk
    sourceBuffer = Buffer.from(await imgDoc.save());
  }
  return PDFDocument.load(sourceBuffer, { ignoreEncryption: true });
}

export interface SlicePdfOptions {
  isHardwareDuplex?: boolean;
  isManualDuplexOdd?: boolean;
  isManualDuplexEven?: boolean;
  shouldAddSeparatorPage?: boolean;
  defaultPageSize?: [number, number];
}

export async function slicePdfForConfigs(
  sourcePdf: PDFDocument,
  configsToProcess: Array<{
    startPage: number;
    endPage: number;
    copies?: number;
    sideMode?: "single_sided" | "double_sided";
  }>,
  options?: SlicePdfOptions,
): Promise<{ outputPdf: PDFDocument; calculatedPages: number }> {
  const outputPdf = await PDFDocument.create();
  let calculatedPages = 0;
  const isHardwareDuplex = Boolean(options?.isHardwareDuplex);
  const isManualDuplexOdd = Boolean(options?.isManualDuplexOdd);
  const isManualDuplexEven = Boolean(options?.isManualDuplexEven);
  const shouldAddSeparatorPage = Boolean(options?.shouldAddSeparatorPage);

  const firstPageRef = sourcePdf.getPageCount() > 0 ? sourcePdf.getPage(0) : null;
  const defaultPageSize: [number, number] = options?.defaultPageSize || (firstPageRef
    ? [firstPageRef.getWidth(), firstPageRef.getHeight()]
    : [595.28, 841.89]);

  for (const config of configsToProcess) {
    const start = Math.max(1, config.startPage);
    const end = Math.min(sourcePdf.getPageCount(), config.endPage);
    const copies = Math.max(1, config.copies ?? 1);

    if (isHardwareDuplex) {
      const pageIndices: number[] = [];
      for (let i = start; i <= end; i++) {
        pageIndices.push(i - 1);
      }
      const rangeCount = pageIndices.length;
      if (rangeCount > 0) {
        for (let c = 0; c < copies; c++) {
          const copiedPages = await outputPdf.copyPages(sourcePdf, pageIndices);
          copiedPages.forEach((p) => outputPdf.addPage(p));
          calculatedPages += rangeCount;

          if (rangeCount % 2 === 1) {
            const lastPage = copiedPages[copiedPages.length - 1];
            const { width, height } = lastPage.getSize();
            outputPdf.addPage([width, height]);
          }
        }
      }
    } else if (isManualDuplexOdd) {
      const oddIndices: number[] = [];
      let printedSeq = 1;
      for (let i = start; i <= end; i++) {
        if (printedSeq % 2 === 1) {
          oddIndices.push(i - 1);
        }
        printedSeq++;
      }
      if (oddIndices.length > 0) {
        for (let c = 0; c < copies; c++) {
          const copiedPages = await outputPdf.copyPages(sourcePdf, oddIndices);
          copiedPages.forEach((p) => outputPdf.addPage(p));
          calculatedPages += oddIndices.length;
        }
      }
    } else if (isManualDuplexEven) {
      const oddPagesInConfig: number[] = [];
      const evenPagesInConfig: number[] = [];
      let printedSeq = 1;
      for (let i = start; i <= end; i++) {
        if (printedSeq % 2 === 1) oddPagesInConfig.push(i);
        else evenPagesInConfig.push(i);
        printedSeq++;
      }

      if (evenPagesInConfig.length > 0) {
        for (let c = 0; c < copies; c++) {
          for (let sheetIdx = 0; sheetIdx < oddPagesInConfig.length; sheetIdx++) {
            const evenPage = evenPagesInConfig[sheetIdx];
            if (evenPage !== undefined) {
              const [copiedPage] = await outputPdf.copyPages(sourcePdf, [evenPage - 1]);
              outputPdf.addPage(copiedPage);
              calculatedPages += 1;
            } else {
              const oddPage = oddPagesInConfig[sheetIdx];
              const [correspondingOdd] = await outputPdf.copyPages(sourcePdf, [oddPage - 1]);
              const { width, height } = correspondingOdd.getSize();
              outputPdf.addPage([width, height]);
            }
          }
        }
      }
    } else {
      const pageIndices: number[] = [];
      for (let i = start; i <= end; i++) {
        pageIndices.push(i - 1);
      }
      if (pageIndices.length > 0) {
        for (let c = 0; c < copies; c++) {
          const copiedPages = await outputPdf.copyPages(sourcePdf, pageIndices);
          copiedPages.forEach((p) => outputPdf.addPage(p));
          calculatedPages += pageIndices.length;
        }
      }
    }
  }

  if (shouldAddSeparatorPage && !isManualDuplexOdd && outputPdf.getPageCount() > 0) {
    if (isHardwareDuplex) {
      outputPdf.addPage(defaultPageSize);
      outputPdf.addPage(defaultPageSize);
    } else {
      outputPdf.addPage(defaultPageSize);
    }
  }

  return { outputPdf, calculatedPages };
}

export function getPreslicedSpoolPath(
  jobId: string,
  duplexStep?: string,
  includeSeparatorPage = false,
  isHardwareDuplex = false,
): string {
  const tempDir = path.join(os.tmpdir(), "printsaathi_spool");
  const stepSuffix = duplexStep && duplexStep !== "none" ? `_${duplexStep}` : "";
  const modeSuffix = `${isHardwareDuplex ? "_hw" : ""}${includeSeparatorPage ? "_sep" : "_nosep"}`;
  return path.join(tempDir, `presliced_${jobId}${stepSuffix}${modeSuffix}.pdf`);
}

export function cleanSpoolDirectory(maxAgeMs = 75 * 60 * 1000): void {
  try {
    const tempDir = path.join(os.tmpdir(), "printsaathi_spool");
    if (!fs.existsSync(tempDir)) return;
    const now = Date.now();
    for (const f of fs.readdirSync(tempDir)) {
      try {
        const fp = path.join(tempDir, f);
        const stat = fs.statSync(fp);
        if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fp);
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export async function presliceJobDocument(
  sourcePdfPath: string,
  jobId: string,
  configs: ClaimedJob["pagesConfig"],
  options?: {
    isHardwareDuplex?: boolean;
    duplexStep?: "odd" | "even" | "all" | "none";
    includeSeparatorPage?: boolean;
  },
): Promise<string | null> {
  try {
    if (!fs.existsSync(sourcePdfPath) || fs.statSync(sourcePdfPath).size === 0) return null;
    const sourcePdf = await loadSourceAsPdfDocument(sourcePdfPath);
    const totalPages = sourcePdf.getPageCount();
    if (totalPages === 0) return null;

    const duplexStep = options?.duplexStep || "none";
    const isManualDuplexOdd = duplexStep === "odd";
    const isManualDuplexEven = duplexStep === "even";
    const hasDoubleSided = configs.some((c) => c.sideMode === "double_sided");
    const isHardwareDuplex = Boolean(options?.isHardwareDuplex && hasDoubleSided && duplexStep === "all");

    const isSimple =
      configs.length === 1 &&
      configs[0].startPage === 1 &&
      configs[0].endPage === totalPages &&
      (configs[0].copies || 1) === 1 &&
      !options?.includeSeparatorPage &&
      !isManualDuplexOdd &&
      !isManualDuplexEven &&
      (!isHardwareDuplex || totalPages % 2 === 0);

    // If simple full print, direct source print will be used; no pre-slice file needed
    if (isSimple) return sourcePdfPath;

    const { outputPdf } = await slicePdfForConfigs(sourcePdf, configs, {
      isHardwareDuplex,
      isManualDuplexOdd,
      isManualDuplexEven,
      shouldAddSeparatorPage: options?.includeSeparatorPage,
    });

    if (outputPdf.getPageCount() === 0) return null;

    const tempDir = path.join(os.tmpdir(), "printsaathi_spool");
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }
    const preslicedPath = getPreslicedSpoolPath(
      jobId,
      duplexStep,
      Boolean(options?.includeSeparatorPage),
      isHardwareDuplex,
    );
    const bytes = await outputPdf.save();
    fs.writeFileSync(preslicedPath, bytes);
    logger.info(
      `⚡ Pre-sliced spool document generated for Job #${jobId.slice(0, 8)} (${outputPdf.getPageCount()} pages ready).`,
    );
    return preslicedPath;
  } catch (err) {
    logger.debug(`Background pre-slicing skipped for Job #${jobId}:`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function prepareAndPrintDocument(
  sourcePdfPath: string,
  job: ClaimedJob,
  targetPrinterName: string,
  pagesConfigOverride?: ClaimedJob["pagesConfig"],
  options?: PrintDocumentOptions,
): Promise<PrintExecutionResult> {
  const isWindows = process.platform === "win32" || os.platform() === "win32";
  const activeConfigs = pagesConfigOverride || job.pagesConfig;
  const shouldAddSeparatorPage =
    options?.includeSeparatorPage !== undefined
      ? options.includeSeparatorPage
      : job.isLastJobForOrder !== undefined
        ? job.isLastJobForOrder
        : true;
  logger.info(`Starting print execution for Job #${job.id.slice(0, 8)} on "${targetPrinterName}" (separator: ${shouldAddSeparatorPage})`);

  let finalPdfPath = sourcePdfPath;
  let tempExtractedPath: string | null = null;
  let preslicedCandidate: string | null = null;
  let preslicedValid = false;

  try {
    if (!isWindows) throw new Error("Physical printing requires Windows; no job was submitted.");
    const targetLower = targetPrinterName.trim().toLowerCase();
    const printer =
      options?.discoveredPrinter && options.discoveredPrinter.name.trim().toLowerCase() === targetLower
        ? options.discoveredPrinter
        : (await discoverWindowsPrinters()).find((p) => p.name.trim().toLowerCase() === targetLower);
    if (!printer || !isPhysicalPrinter(printer)) {
      throw new Error(`Printer "${targetPrinterName}" is not an installed physical Windows printer.`);
    }
    if (printer.status === "offline") {
      logger.info(
        `Target printer "${targetPrinterName}" is currently offline. Document will be spooled to Windows print queue and will print once connected.`,
      );
    }
    if (
      activeConfigs?.some(
        (config) => config.colorMode !== activeConfigs[0].colorMode || config.paperSize !== activeConfigs[0].paperSize,
      )
    ) {
      throw new Error("Mixed paper/color settings must be submitted as separate print groups.");
    }
    const sourcePdf = await loadSourceAsPdfDocument(sourcePdfPath);
    for (const config of activeConfigs || []) {
      if (
        !Number.isInteger(config.startPage) ||
        !Number.isInteger(config.endPage) ||
        config.startPage < 1 ||
        config.endPage < config.startPage ||
        config.endPage > sourcePdf.getPageCount()
      ) {
        throw new Error("Invalid print page range; no pages were submitted.");
      }
    }

    const targetSupportsHardwareDuplex = Boolean(printer.capabilities?.duplexSupport);
    const hasDoubleSidedConfig = (activeConfigs || []).some((c) => c.sideMode === "double_sided");

    // Strict hardware isolation guards:
    // 1. Guard against B&W job sent to color printer (unless allowColorFallback is enabled)
    const isBwJob = (activeConfigs || []).every((c) => c.colorMode === "black_and_white");
    if (isBwJob && printer.capabilities?.colorSupport === true && !job.allowColorFallback) {
      throw new Error(
        `Hardware Isolation Violation: Black & White job #${job.id.slice(0, 8)} cannot be sent to Color printer "${printer.name}" to prevent wasting color ink/toner.`,
      );
    }
    // 2. Guard against Color job sent to monochrome printer (unless mono fallback enabled)
    const isColorJob = (activeConfigs || []).some((c) => c.colorMode === "color");
    if (isColorJob && !printer.capabilities?.colorSupport && !job.allowMonoFallback) {
      throw new Error(
        `Hardware Isolation Violation: Color job #${job.id.slice(0, 8)} cannot be sent to Monochrome printer "${printer.name}".`,
      );
    }

    // 3. Guard against Duplex job sent directly to simplex printer without duplexStep
    if (hasDoubleSidedConfig && !targetSupportsHardwareDuplex && !job.duplexStep) {
      throw new Error(
        `Hardware Isolation Violation: Double-sided job #${job.id.slice(0, 8)} cannot be sent to Simplex printer "${printer.name}".`,
      );
    }

    // Determine duplex execution step/mode:
    // If duplexStep is explicitly "odd" or "even", execute that specific manual pass.
    // Otherwise, if the job has double-sided configs:
    //   - If target printer supports hardware duplex -> execute in a single pass ("all" / hardware)
    //   - If target printer is simplex -> execute Step 1 ("odd" / manual duplex)
    let duplexStep = job.duplexStep;
    if (hasDoubleSidedConfig) {
      if (!duplexStep || duplexStep === "none") {
        duplexStep = targetSupportsHardwareDuplex ? "all" : "odd";
      }
    } else if (!duplexStep) {
      duplexStep = "none";
    }

    const isHardwareDuplex = hasDoubleSidedConfig && duplexStep === "all";
    const isManualDuplexOdd = duplexStep === "odd";
    const isManualDuplexEven = duplexStep === "even";

    logger.info(
      `Job #${job.id.slice(0, 8)} duplex mode: ${
        isHardwareDuplex
          ? "Hardware Duplex (Single Pass)"
          : isManualDuplexOdd
            ? "Manual Duplex (Step 1: Odd Pages)"
            : isManualDuplexEven
              ? "Manual Duplex (Step 2: Even Pages)"
              : "Single-Sided"
      }`,
    );

    let calculatedPages = 0;

    const firstPageRef = sourcePdf.getPageCount() > 0 ? sourcePdf.getPage(0) : null;
    const defaultPageSize: [number, number] = firstPageRef
      ? [firstPageRef.getWidth(), firstPageRef.getHeight()]
      : [595.28, 841.89]; // Standard A4 points

    const configsToProcess =
      activeConfigs && activeConfigs.length > 0
        ? activeConfigs
        : [
            {
              startPage: 1,
              endPage: sourcePdf.getPageCount(),
              copies: 1,
              sideMode: hasDoubleSidedConfig ? ("double_sided" as const) : ("single_sided" as const),
              colorMode: "black_and_white" as const,
              paperSize: "a4" as const,
            },
          ];

    let outputPdf: PDFDocument = sourcePdf;

    const isSimpleFullPrint =
      configsToProcess.length === 1 &&
      configsToProcess[0].startPage === 1 &&
      configsToProcess[0].endPage === sourcePdf.getPageCount() &&
      configsToProcess[0].copies === 1 &&
      !isManualDuplexOdd &&
      !isManualDuplexEven;

    preslicedCandidate = getPreslicedSpoolPath(
      job.id,
      job.duplexStep,
      shouldAddSeparatorPage,
      isHardwareDuplex,
    );
    preslicedValid = false;

    if (!pagesConfigOverride && !isSimpleFullPrint && fs.existsSync(preslicedCandidate) && fs.statSync(preslicedCandidate).size > 0) {
      try {
        const preslicedDoc = await PDFDocument.load(fs.readFileSync(preslicedCandidate), { ignoreEncryption: true });
        if (preslicedDoc.getPageCount() > 0) {
          outputPdf = preslicedDoc;
          calculatedPages = preslicedDoc.getPageCount();
          finalPdfPath = preslicedCandidate;
          preslicedValid = true;
          logger.info(
            `⚡ Instant Pre-sliced Hit: Using pre-sliced spool PDF for Job #${job.id.slice(0, 8)} (${calculatedPages} pages, 0ms latency).`,
          );
        }
      } catch {
        preslicedValid = false;
      }
    }

    if (!preslicedValid) {
      if (isSimpleFullPrint) {
        outputPdf = sourcePdf;
        calculatedPages = sourcePdf.getPageCount();

        if (isHardwareDuplex && calculatedPages % 2 === 1) {
          outputPdf.addPage(defaultPageSize);
        }

        if (shouldAddSeparatorPage) {
          if (isHardwareDuplex) {
            outputPdf.addPage(defaultPageSize);
            outputPdf.addPage(defaultPageSize);
          } else {
            outputPdf.addPage(defaultPageSize);
          }
        }
      } else {
        const sliced = await slicePdfForConfigs(sourcePdf, configsToProcess, {
          isHardwareDuplex,
          isManualDuplexOdd,
          isManualDuplexEven,
          shouldAddSeparatorPage,
          defaultPageSize,
        });
        outputPdf = sliced.outputPdf;
        calculatedPages = sliced.calculatedPages;
      }
    }

    if (outputPdf.getPageCount() === 0) {
      logger.info(`Job #${job.id.slice(0, 8)}: No pages to print for step "${duplexStep || "standard"}".`);
      return {
        success: true,
        status: "PRINT_SUBMITTED",
        printerName: targetPrinterName,
        pagesSubmitted: 0,
        duplexModeUsed: isHardwareDuplex
          ? "hardware"
          : isManualDuplexOdd
            ? "manual_odd"
            : isManualDuplexEven
              ? "manual_even"
              : "simplex",
      };
    }

    const canDirectPrintSource =
      isSimpleFullPrint &&
      !shouldAddSeparatorPage &&
      (!isHardwareDuplex || calculatedPages % 2 === 0);

    if (preslicedValid) {
      finalPdfPath = preslicedCandidate;
    } else if (canDirectPrintSource) {
      finalPdfPath = sourcePdfPath;
    } else {
      const outputBytes = await outputPdf.save();
      const tempDir = path.join(os.tmpdir(), "printsaathi_spool");
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }
      tempExtractedPath = path.join(tempDir, `job_${job.id}_${Date.now()}_spooled.pdf`);
      fs.writeFileSync(tempExtractedPath, outputBytes);
      finalPdfPath = tempExtractedPath;
    }

    const settings = ["shrink"];
    const config = activeConfigs?.[0];
    if (isHardwareDuplex) {
      settings.push("duplex");
    } else {
      settings.push("simplex");
    }
    if (config) {
      settings.push(config.colorMode === "color" && printer.capabilities?.colorSupport ? "color" : "monochrome");
      if (config.paperSize) {
        settings.push(`paper=${config.paperSize.toUpperCase()}`);
      }
    }
    const executable = rendererPath();
    logger.info(
      `Rendering PDF and submitting to Windows printer "${targetPrinterName}" with settings: ${settings.join(",")}`,
    );
    if (printer.isSleeping || printer.status === "offline") {
      wakeWindowsPrinterOptimistic(targetPrinterName);
    }

    await submitToPrinterSerialized(targetPrinterName, async () => {
      const preQueueCount = process.env.NODE_ENV === "test" ? 0 : await getPrinterQueueCount(targetPrinterName);
      try {
        await execFileAsync(
          executable,
          ["-print-to", targetPrinterName, "-silent", "-print-settings", settings.join(","), finalPdfPath],
          { timeout: 120000, windowsHide: true },
        );
      } catch (sumatraErr) {
        if (process.env.NODE_ENV !== "test") {
          const postQueueCount = await getPrinterQueueCount(targetPrinterName, true);
          if (postQueueCount > preQueueCount) {
            logger.warn(
              `SumatraPDF returned error on "${targetPrinterName}", but spooler queue count increased (${preQueueCount} -> ${postQueueCount}). Avoiding duplicate retry.`,
            );
            return;
          }
        }
        logger.warn(
          `Immediate print submission failed on "${targetPrinterName}". Attempting forced wake-up and retry...`,
          { error: sumatraErr },
        );
        await wakeWindowsPrinter(targetPrinterName, true);
        await execFileAsync(
          executable,
          ["-print-to", targetPrinterName, "-silent", "-print-settings", settings.join(","), finalPdfPath],
          { timeout: 120000, windowsHide: true },
        );
      }
    });
    logger.info(`Job #${job.id.slice(0, 8)} submitted to "${targetPrinterName}"; physical completion is unconfirmed.`);
    return {
      success: true,
      status: "PRINT_SUBMITTED",
      printerName: targetPrinterName,
      pagesSubmitted: calculatedPages,
      duplexModeUsed: isHardwareDuplex
        ? "hardware"
        : isManualDuplexOdd
          ? "manual_odd"
          : isManualDuplexEven
            ? "manual_even"
            : "simplex",
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : "Print execution error";
    logger.error(`Print execution failed for Job #${job.id.slice(0, 8)}: ${errorMsg}`);
    return {
      success: false,
      status: "PRINT_FAILED",
      printerName: targetPrinterName,
      pagesSubmitted: 0,
      errorMessage: errorMsg,
    };
  } finally {
    // In test environments, delete immediately for assertions; in production, delay cleanup so Windows Spooler finishes reading bytes
    if (tempExtractedPath && fs.existsSync(tempExtractedPath)) {
      if (process.env.NODE_ENV === "test") {
        try {
          fs.unlinkSync(tempExtractedPath);
        } catch {
          // Ignore deletion errors in test
        }
      } else {
        const fileToClean = tempExtractedPath;
        setTimeout(() => {
          try {
            if (fs.existsSync(fileToClean)) {
              fs.unlinkSync(fileToClean);
            }
          } catch {
            // Ignore deletion errors
          }
        }, 60000);
      }
    }
    if (preslicedValid && preslicedCandidate && fs.existsSync(preslicedCandidate)) {
      const candidatePath = preslicedCandidate;
      if (process.env.NODE_ENV === "test") {
        try {
          fs.unlinkSync(candidatePath);
        } catch {
          // Ignore deletion errors in test
        }
      } else {
        setTimeout(() => {
          try {
            if (fs.existsSync(candidatePath)) {
              fs.unlinkSync(candidatePath);
            }
          } catch {
            // Ignore deletion errors
          }
        }, 60000);
      }
    }
  }
}

export interface BatchPrintItem {
  sourcePath: string;
  job: ClaimedJob;
  pagesConfigOverride?: ClaimedJob["pagesConfig"];
}

export async function prepareAndPrintBatch(
  batchItems: BatchPrintItem[],
  targetPrinterName: string,
  options?: PrintDocumentOptions,
): Promise<PrintExecutionResult> {
  if (batchItems.length === 0) {
    return {
      success: true,
      status: "PRINT_SUBMITTED",
      printerName: targetPrinterName,
      pagesSubmitted: 0,
      duplexModeUsed: "simplex",
    };
  }

  if (batchItems.length === 1) {
    return prepareAndPrintDocument(
      batchItems[0].sourcePath,
      batchItems[0].job,
      targetPrinterName,
      batchItems[0].pagesConfigOverride,
      options,
    );
  }

  const isWindows = process.platform === "win32" || os.platform() === "win32";
  const firstJob = batchItems[0].job;
  const lastJob = batchItems[batchItems.length - 1].job;
  const shouldAddSeparatorPage =
    options?.includeSeparatorPage !== undefined
      ? options.includeSeparatorPage
      : lastJob.isLastJobForOrder !== undefined
        ? lastJob.isLastJobForOrder
        : true;

  logger.info(
    `Starting batch print execution for ${batchItems.length} jobs (Order #${firstJob.orderId?.slice(0, 8)}) on "${targetPrinterName}" (separator: ${shouldAddSeparatorPage})`,
  );

  let tempExtractedPath: string | null = null;

  try {
    if (!isWindows) throw new Error("Physical printing requires Windows; no job was submitted.");
    const targetLower = targetPrinterName.trim().toLowerCase();
    const printer =
      options?.discoveredPrinter && options.discoveredPrinter.name.trim().toLowerCase() === targetLower
        ? options.discoveredPrinter
        : (await discoverWindowsPrinters()).find((p) => p.name.trim().toLowerCase() === targetLower);
    if (!printer || !isPhysicalPrinter(printer)) {
      throw new Error(`Printer "${targetPrinterName}" is not an installed physical Windows printer.`);
    }
    if (printer.status === "offline") {
      logger.info(
        `Target printer "${targetPrinterName}" is currently offline. Batch will be spooled to Windows print queue and will print once connected.`,
      );
    }

    const targetSupportsHardwareDuplex = Boolean(printer.capabilities?.duplexSupport);
    const hasDoubleSided = batchItems.some((item) =>
      (item.pagesConfigOverride || item.job.pagesConfig || []).some((c) => c.sideMode === "double_sided"),
    );

    // Hardware isolation checks
    const anyColorJob = batchItems.some((item) =>
      (item.pagesConfigOverride || item.job.pagesConfig || []).some((c) => c.colorMode === "color"),
    );
    const allowMonoFallback = batchItems.some((item) => item.job.allowMonoFallback);
    if (anyColorJob && !printer.capabilities?.colorSupport && !allowMonoFallback) {
      throw new Error(
        `Hardware Isolation Violation: Color jobs cannot be sent to Monochrome printer "${printer.name}" without monochrome fallback enabled.`,
      );
    }

    const allBwJobs = batchItems.every((item) =>
      (item.pagesConfigOverride || item.job.pagesConfig || []).every((c) => c.colorMode === "black_and_white"),
    );
    const allowColorFallback = batchItems.every((item) => item.job.allowColorFallback);
    if (allBwJobs && printer.capabilities?.colorSupport === true && !allowColorFallback) {
      throw new Error(
        `Hardware Isolation Violation: Black & White batch cannot be sent to Color printer "${printer.name}" without color fallback enabled.`,
      );
    }

    if (hasDoubleSided && !targetSupportsHardwareDuplex) {
      throw new Error(
        `Hardware Isolation Violation: Double-sided batch cannot be sent directly to Simplex printer "${printer.name}".`,
      );
    }

    const isHardwareDuplex = hasDoubleSided && targetSupportsHardwareDuplex;
    const itemFailures: Array<{ jobId: string; errorMessage: string }> = [];
    const { totalCalculatedPages, batchSpoolPath } = await withBatchPdfBuildSlot(async () => {
      const outputPdf = await PDFDocument.create();
      let calcPages = 0;
      let defaultPageSize: [number, number] = [595.28, 841.89];

      for (let itemIdx = 0; itemIdx < batchItems.length; itemIdx++) {
        const item = batchItems[itemIdx];
        let sourcePdf: PDFDocument | null = null;
        try {
          sourcePdf = await loadSourceAsPdfDocument(item.sourcePath);
          const activeConfigs = item.pagesConfigOverride || item.job.pagesConfig;
          const configsToProcess =
            activeConfigs && activeConfigs.length > 0
              ? activeConfigs
              : [
                  {
                    startPage: 1,
                    endPage: sourcePdf.getPageCount(),
                    copies: 1,
                    sideMode: hasDoubleSided ? ("double_sided" as const) : ("single_sided" as const),
                    colorMode: "black_and_white" as const,
                    paperSize: "a4" as const,
                  },
                ];

          if (sourcePdf.getPageCount() > 0) {
            const firstP = sourcePdf.getPage(0);
            defaultPageSize = [firstP.getWidth(), firstP.getHeight()];
          }

          for (const config of configsToProcess) {
            const start = Math.max(1, config.startPage);
            const end = Math.min(sourcePdf.getPageCount(), config.endPage);
            const copies = Math.max(1, config.copies ?? 1);

            const pageIndices: number[] = [];
            for (let i = start; i <= end; i++) {
              pageIndices.push(i - 1);
            }

            const rangeCount = pageIndices.length;
            if (rangeCount > 0) {
              for (let c = 0; c < copies; c++) {
                const copiedPages = await outputPdf.copyPages(sourcePdf, pageIndices);
                copiedPages.forEach((p) => outputPdf.addPage(p));
                calcPages += rangeCount;

                // In hardware duplex, if a document or copy has an odd number of pages,
                // pad with an empty page so the next document doesn't print on the back side!
                if (isHardwareDuplex && rangeCount % 2 === 1) {
                  const lastP = copiedPages[copiedPages.length - 1];
                  const { width, height } = lastP.getSize();
                  outputPdf.addPage([width, height]);
                }
              }
            }
          }
        } catch (itemErr) {
          const msg = itemErr instanceof Error ? itemErr.message : "Failed to load document pages for printing.";
          logger.error(
            `Isolating broken file "${item.job.document?.originalFilename || item.job.id}" in batch so healthy files print in sequence: ${msg}`,
          );
          itemFailures.push({ jobId: item.job.id, errorMessage: msg });
        } finally {
          // Drop reference immediately for GC and yield between files on large batches so low-end CPUs keep UI & heartbeats responsive
          sourcePdf = null;
        }
        if (batchItems.length >= 4 && itemIdx < batchItems.length - 1) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }

      if (outputPdf.getPageCount() === 0) {
        return { totalCalculatedPages: 0, batchSpoolPath: null as string | null };
      }

      // Append blank separator page only once at the end of the batch
      if (shouldAddSeparatorPage) {
        if (isHardwareDuplex) {
          outputPdf.addPage(defaultPageSize);
          outputPdf.addPage(defaultPageSize);
        } else {
          outputPdf.addPage(defaultPageSize);
        }
      }

      const outputBytes = await outputPdf.save();
      const tempDir = path.join(os.tmpdir(), "printsaathi_spool");
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }
      const spooledPath = path.join(tempDir, `batch_${firstJob.orderId || firstJob.id}_${Date.now()}_spooled.pdf`);
      fs.writeFileSync(spooledPath, outputBytes);
      return { totalCalculatedPages: calcPages, batchSpoolPath: spooledPath };
    });

    if (!batchSpoolPath || totalCalculatedPages === 0) {
      if (itemFailures.length > 0 && itemFailures.length === batchItems.length) {
        return {
          success: false,
          status: "PRINT_FAILED",
          printerName: targetPrinterName,
          pagesSubmitted: 0,
          errorMessage: itemFailures[0].errorMessage,
          failedItems: itemFailures,
        };
      }
      return {
        success: true,
        status: "PRINT_SUBMITTED",
        printerName: targetPrinterName,
        pagesSubmitted: 0,
        duplexModeUsed: isHardwareDuplex ? "hardware" : "simplex",
        ...(itemFailures.length > 0 ? { failedItems: itemFailures } : {}),
      };
    }
    tempExtractedPath = batchSpoolPath;

    const settings = ["shrink"];
    if (isHardwareDuplex) {
      settings.push("duplex");
    } else {
      settings.push("simplex");
    }
    const firstConfig = (batchItems[0].pagesConfigOverride || batchItems[0].job.pagesConfig)?.[0];
    if (anyColorJob && printer.capabilities?.colorSupport) {
      settings.push("color");
    } else {
      settings.push("monochrome");
    }
    if (firstConfig?.paperSize) {
      settings.push(`paper=${firstConfig.paperSize.toUpperCase()}`);
    }

    const executable = rendererPath();
    logger.info(
      `Rendering combined batch PDF (${totalCalculatedPages} pages across ${batchItems.length} items) and submitting to Windows printer "${targetPrinterName}" with settings: ${settings.join(",")}`,
    );
    if (printer.isSleeping || printer.status === "offline") {
      wakeWindowsPrinterOptimistic(targetPrinterName);
    }

    await submitToPrinterSerialized(targetPrinterName, async () => {
      const preQueueCount = process.env.NODE_ENV === "test" ? 0 : await getPrinterQueueCount(targetPrinterName);
      try {
        await execFileAsync(
          executable,
          ["-print-to", targetPrinterName, "-silent", "-print-settings", settings.join(","), batchSpoolPath],
          { timeout: 180000, windowsHide: true },
        );
      } catch (sumatraErr) {
        if (process.env.NODE_ENV !== "test") {
          const postQueueCount = await getPrinterQueueCount(targetPrinterName, true);
          if (postQueueCount > preQueueCount) {
            logger.warn(
              `SumatraPDF returned error on batch "${targetPrinterName}", but spooler queue count increased (${preQueueCount} -> ${postQueueCount}). Avoiding duplicate retry.`,
            );
            return;
          }
        }
        logger.warn(
          `Immediate batch print submission failed on "${targetPrinterName}". Attempting forced wake-up and retry...`,
          { error: sumatraErr },
        );
        await wakeWindowsPrinter(targetPrinterName, true);
        await execFileAsync(
          executable,
          ["-print-to", targetPrinterName, "-silent", "-print-settings", settings.join(","), batchSpoolPath],
          { timeout: 180000, windowsHide: true },
        );
      }
    });

    logger.info(
      `Batch for Order #${firstJob.orderId?.slice(0, 8)} (${batchItems.length} docs) submitted to "${targetPrinterName}".`,
    );

    return {
      success: true,
      status: "PRINT_SUBMITTED",
      printerName: targetPrinterName,
      pagesSubmitted: totalCalculatedPages,
      duplexModeUsed: isHardwareDuplex ? "hardware" : "simplex",
      ...(itemFailures.length > 0 ? { failedItems: itemFailures } : {}),
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : "Print batch execution error";
    logger.error(`Batch print execution failed for Order #${firstJob.orderId?.slice(0, 8)}: ${errorMsg}`);
    return {
      success: false,
      status: "PRINT_FAILED",
      printerName: targetPrinterName,
      pagesSubmitted: 0,
      errorMessage: errorMsg,
    };
  } finally {
    if (tempExtractedPath && fs.existsSync(tempExtractedPath)) {
      if (process.env.NODE_ENV === "test") {
        try {
          fs.unlinkSync(tempExtractedPath);
        } catch {
          // ignore
        }
      } else {
        const fileToClean = tempExtractedPath;
        setTimeout(() => {
          try {
            if (fs.existsSync(fileToClean)) fs.unlinkSync(fileToClean);
          } catch {
            // ignore
          }
        }, 60000);
      }
    }
  }
}
