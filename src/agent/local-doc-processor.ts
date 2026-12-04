import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { pathToFileURL } from "node:url";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from "pdf-lib";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sharpModule: any = undefined;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getSharp(): any {
  if (sharpModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      sharpModule = require("sharp");
    } catch {
      sharpModule = null;
    }
  }
  return sharpModule;
}
import mammoth from "mammoth";
import { getDocumentCacheDirectory } from "./config";
import { logger } from "./logger";
import { renderPdfFirstPage } from "./pdf-preview";
import {
  needsUnicodePdfRenderer,
  renderUnicodeDocxHtmlToPdf,
  renderUnicodeTextToPdf,
} from "./unicode-pdf-render";

const execute = promisify(execFile);

async function listProcessPids(imageName: string): Promise<Set<number>> {
  if (process.platform !== "win32") return new Set();
  try {
    const { stdout } = await execute("tasklist", ["/NH", "/FO", "CSV", "/FI", `IMAGENAME eq ${imageName}`], {
      timeout: 5000,
      windowsHide: true,
    });
    const pids = new Set<number>();
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^"[^"]+","(\d+)"/);
      if (m) pids.add(Number.parseInt(m[1], 10));
    }
    return pids;
  } catch {
    return new Set();
  }
}

async function runOfficeComScript(
  imageName: "WINWORD.EXE" | "POWERPNT.EXE" | "EXCEL.EXE",
  script: string,
): Promise<void> {
  const beforePids = await listProcessPids(imageName);
  try {
    await execute("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      timeout: 60000,
      windowsHide: true,
    });
  } catch (err) {
    if (process.platform === "win32") {
      const afterPids = await listProcessPids(imageName);
      for (const pid of afterPids) {
        if (!beforePids.has(pid)) {
          await execute("taskkill", ["/F", "/PID", String(pid)], { timeout: 5000, windowsHide: true }).catch(() => {});
        }
      }
    }
    throw err;
  }
}

class AsyncSemaphore {
  private active = 0;
  private peakActive = 0;
  private waitQueue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    this.active += 1;
    if (this.active > this.peakActive) {
      this.peakActive = this.active;
    }
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  getStats() {
    return { active: this.active, peakActive: this.peakActive, queued: this.waitQueue.length, limit: this.maxConcurrent };
  }

  resetPeak() {
    this.peakActive = this.active;
  }
}

export function getRecommendedConversionConcurrency(): number {
  const cpuCount = os.cpus()?.length || 2;
  const totalMemGb = os.totalmem() / (1024 * 1024 * 1024);
  if (cpuCount <= 4 || totalMemGb < 6) {
    return 2;
  }
  return cpuCount >= 8 && totalMemGb >= 12 ? 3 : 2;
}

// Global semaphores across ALL concurrent WhatsApp senders so a low-end i3 laptop
// never spawns 10-20 LibreOffice / MS Office / PDF renderers simultaneously.
const docConversionSemaphore = new AsyncSemaphore(getRecommendedConversionConcurrency());
const officeProcessSemaphore = new AsyncSemaphore(1);

export function getLocalDocProcessorStats() {
  return {
    conversion: docConversionSemaphore.getStats(),
    officeProcess: officeProcessSemaphore.getStats(),
  };
}

export function resetLocalDocProcessorStats() {
  docConversionSemaphore.resetPeak();
  officeProcessSemaphore.resetPeak();
}

export interface ProcessedLocalDocument {
  id: string;
  filename: string;
  cachedPdfPath: string;
  pageCount: number;
  sizeBytes: number;
  previewBase64?: string;
}

const imageExtensions = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
  ".heif",
  ".avif",
  ".gif",
  ".bmp",
  ".tif",
  ".tiff",
  ".svg",
]);

/**
 * Normalizes an incoming document or image locally on the Windows Desktop Agent,
 * writes the high-resolution printable PDF directly into the local SSD cache,
 * and generates a lightweight preview thumbnail for the customer's phone.
 */
export async function processAndCacheDocument(
  rawBuffer: Buffer,
  rawFilename: string,
  mimetype: string,
): Promise<ProcessedLocalDocument> {
  return docConversionSemaphore.run(() => processAndCacheDocumentInternal(rawBuffer, rawFilename, mimetype));
}

async function processAndCacheDocumentInternal(
  rawBuffer: Buffer,
  rawFilename: string,
  mimetype: string,
): Promise<ProcessedLocalDocument> {
  const documentId = crypto.randomUUID();
  const cacheDir = getDocumentCacheDirectory();
  const cachedPdfPath = path.join(cacheDir, `doc_${documentId}.pdf`);
  const ext = path.extname(rawFilename).toLowerCase();

  const isPdf = ext === ".pdf" || mimetype.includes("pdf");
  const isImage = !isPdf && (mimetype.startsWith("image/") || imageExtensions.has(ext));
  const isWord = !isPdf && !isImage && (ext === ".docx" || ext === ".doc" || ext === ".rtf");
  const isPowerPoint = !isPdf && !isImage && !isWord && (ext === ".pptx" || ext === ".ppt" || ext === ".odp");
  const isExcel = !isPdf && !isImage && !isWord && !isPowerPoint && (ext === ".xlsx" || ext === ".xls" || ext === ".ods");
  const isText =
    !isPdf &&
    !isImage &&
    !isWord &&
    !isPowerPoint &&
    !isExcel &&
    (ext === ".txt" ||
      ext === ".csv" ||
      ext === ".tsv" ||
      ext === ".log" ||
      ext === ".md" ||
      ext === ".json" ||
      ext === ".sql" ||
      ext === ".py" ||
      ext === ".js" ||
      ext === ".ts" ||
      ext === ".html" ||
      ext === ".xml" ||
      ext === ".sh" ||
      ext === ".css" ||
      ext === ".yaml" ||
      ext === ".yml" ||
      mimetype.startsWith("text/"));

  if (!isPdf && !isImage && !isWord && !isPowerPoint && !isExcel && !isText) {
    throw new Error(
      "unsupported file type. Please send a PDF, image (JPG/PNG/HEIC), Word document (.docx), PowerPoint presentation (.pptx), Excel sheet (.xlsx), or text file.",
    );
  }

  let finalPdfBuffer: Buffer = Buffer.alloc(0);
  let pageCount = 1;
  let previewBuffer: Buffer | undefined;

  if (isPdf) {
    finalPdfBuffer = rawBuffer;

    // Check encryption and extract page count
    try {
      const pdf = await PDFDocument.load(rawBuffer, { ignoreEncryption: false });
      if (pdf.isEncrypted) {
        throw new Error("Document is password-protected. Please unlock or send an unprotected copy.");
      }
      pageCount = pdf.getPageCount();
    } catch (pdfErr) {
      const msg = pdfErr instanceof Error ? pdfErr.message : String(pdfErr);
      if (msg.includes("password") || msg.includes("encrypted") || msg.includes("Password")) {
        throw new Error("Document is password-protected. Please unlock or send an unprotected copy.");
      }
      // Fallback regex page count extraction
      const text = rawBuffer.toString("latin1");
      const rootMatches = text.match(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/);
      if (rootMatches && rootMatches[1]) {
        pageCount = parseInt(rootMatches[1], 10);
      } else {
        const pageMatches = text.match(/\/Type\s*\/Page\b(?!\s*s)/g);
        pageCount = pageMatches && pageMatches.length > 0 ? pageMatches.length : 1;
      }
    }

    // Render full-page high-resolution page 1 thumbnail from PDF (all text, tables, fonts, barcodes, graphics)
    try {
      const rendered = await renderPdfFirstPage(rawBuffer, 800);
      const sharpFn = getSharp();
      if (rendered?.buffer && sharpFn) {
        previewBuffer = await sharpFn(rendered.buffer, { limitInputPixels: 268402689 })
          .rotate()
          .resize({ width: 640, height: 900, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 75, mozjpeg: true })
          .toBuffer();
      } else if (rendered?.buffer && rendered.buffer.length <= 4 * 1024 * 1024) {
        previewBuffer = rendered.buffer;
      }
    } catch (err) {
      logger.debug("Local PDF preview generation failed:", { error: String(err) });
    }
  } else if (isImage) {
    const pdf = await PDFDocument.create();
    let embeddedImage;
    const isPng = rawBuffer.subarray(0, 4).toString("hex") === "89504e47" || ext === ".png";
    let thumbBuf: Buffer | undefined = undefined;
    let processedBuffer: Buffer = rawBuffer;

    const sharpFn = getSharp();
    if (sharpFn) {
      try {
        const baseSharp = sharpFn(rawBuffer, { limitInputPixels: 268402689 })
          .rotate()
          .toColorspace("srgb")
          .flatten({ background: "white" });

        const [jpeg, thumb] = await Promise.all([
          baseSharp.clone().jpeg({ quality: 90 }).toBuffer(),
          baseSharp
            .clone()
            .resize({ width: 720, height: 1020, fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 78, mozjpeg: true })
            .toBuffer(),
        ]);
        processedBuffer = jpeg;
        thumbBuf = thumb;
      } catch (err) {
        logger.debug("Sharp image processing skipped:", { error: err });
      }
    }

    // Robust canvas fallback if sharp wasn't available or couldn't process this image
    if (!thumbBuf) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { createCanvas, loadImage } = require("@napi-rs/canvas");
        const img = await loadImage(rawBuffer);
        const canvas = createCanvas(img.width, img.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, img.width, img.height);
        ctx.drawImage(img, 0, 0);
        processedBuffer = canvas.toBuffer("image/jpeg");

        const scale = Math.min(720 / img.width, 1020 / img.height, 1);
        const tw = Math.max(1, Math.round(img.width * scale));
        const th = Math.max(1, Math.round(img.height * scale));
        const thumbCanvas = createCanvas(tw, th);
        const tctx = thumbCanvas.getContext("2d");
        tctx.fillStyle = "#ffffff";
        tctx.fillRect(0, 0, tw, th);
        tctx.drawImage(img, 0, 0, tw, th);
        thumbBuf = thumbCanvas.toBuffer("image/jpeg");
      } catch (canvasErr) {
        logger.debug("Canvas image processing fallback skipped:", { error: canvasErr });
      }
    }

    // If native modules (sharp/canvas) are not available, rawBuffer is already a valid image (e.g. WhatsApp photo)
    if (!thumbBuf && rawBuffer.length <= 4 * 1024 * 1024) {
      thumbBuf = rawBuffer;
    }

    try {
      if (isPng && !thumbBuf) {
        embeddedImage = await pdf.embedPng(processedBuffer);
      } else {
        embeddedImage = await pdf.embedJpg(processedBuffer);
      }
    } catch {
      try {
        embeddedImage = await pdf.embedJpg(processedBuffer);
      } catch {
        embeddedImage = await pdf.embedPng(processedBuffer);
      }
    }

    previewBuffer = thumbBuf || (processedBuffer.length <= 4 * 1024 * 1024 ? processedBuffer : rawBuffer);

    const isLandscape = embeddedImage.width > embeddedImage.height * 1.15;
    const pageWidth = isLandscape ? 841.89 : 595.28;
    const pageHeight = isLandscape ? 595.28 : 841.89;
    const margin = 36;
    const contentW = pageWidth - margin * 2;
    const contentH = pageHeight - margin * 2;

    const scale = Math.min(contentW / embeddedImage.width, contentH / embeddedImage.height);
    const width = embeddedImage.width * scale;
    const height = embeddedImage.height * scale;

    const page = pdf.addPage([pageWidth, pageHeight]);
    page.drawImage(embeddedImage, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    });

    finalPdfBuffer = Buffer.from(await pdf.save());
    pageCount = 1;
  } else if (isText) {
    // Plain text, CSV, Code, Markdown, JSON, SQL document conversion
    const textContent = rawBuffer.toString("utf-8");
    finalPdfBuffer = await renderTextToPdf(textContent, rawFilename);
    const pdf = await PDFDocument.load(finalPdfBuffer, { ignoreEncryption: true });
    pageCount = pdf.getPageCount();
  } else if (isPowerPoint) {
    // High-Fidelity PowerPoint (.pptx / .ppt / .odp) presentation conversion
    let converted = false;

    // 1. High-fidelity conversion via Microsoft PowerPoint COM automation
    if (process.platform === "win32") {
      try {
        finalPdfBuffer = await convertWithPowerPoint(ext, rawBuffer);
        converted = true;
        logger.info(`⚡ Exact Microsoft PowerPoint COM layout conversion succeeded for "${rawFilename}".`);
      } catch (comErr) {
        logger.debug("PowerPoint COM conversion not available, trying next fallback:", { error: String(comErr) });
      }
    }

    // 2. High-fidelity conversion via LibreOffice headless (if installed)
    if (!converted) {
      try {
        finalPdfBuffer = await convertWithLibreOffice(ext, rawBuffer);
        converted = true;
        logger.info(`⚡ LibreOffice headless presentation conversion succeeded for "${rawFilename}".`);
      } catch (loErr) {
        logger.debug("LibreOffice presentation conversion not available:", { error: String(loErr) });
      }
    }

    if (!converted) {
      throw new Error(
        `Could not convert presentation "${rawFilename}" to PDF. Please export your slides as a PDF and send again.`,
      );
    }

    const pdf = await PDFDocument.load(finalPdfBuffer, { ignoreEncryption: true });
    pageCount = pdf.getPageCount();
  } else if (isExcel) {
    // High-Fidelity Excel (.xlsx / .xls / .ods) spreadsheet conversion
    let converted = false;

    // 1. High-fidelity conversion via Microsoft Excel COM automation
    if (process.platform === "win32") {
      try {
        finalPdfBuffer = await convertWithExcel(ext, rawBuffer);
        converted = true;
        logger.info(`⚡ Exact Microsoft Excel COM layout conversion succeeded for "${rawFilename}".`);
      } catch (comErr) {
        logger.debug("Excel COM conversion not available, trying next fallback:", { error: String(comErr) });
      }
    }

    // 2. High-fidelity conversion via LibreOffice headless (if installed)
    if (!converted) {
      try {
        finalPdfBuffer = await convertWithLibreOffice(ext, rawBuffer);
        converted = true;
        logger.info(`⚡ LibreOffice headless spreadsheet conversion succeeded for "${rawFilename}".`);
      } catch (loErr) {
        logger.debug("LibreOffice spreadsheet conversion not available:", { error: String(loErr) });
      }
    }

    if (!converted) {
      throw new Error(
        `Could not convert spreadsheet "${rawFilename}" to PDF. Please export your sheet as a PDF and send again.`,
      );
    }

    const pdf = await PDFDocument.load(finalPdfBuffer, { ignoreEncryption: true });
    pageCount = pdf.getPageCount();
  } else {
    // High-Fidelity Word (.docx / .doc / .rtf) document conversion
    let converted = false;

    // 1. High-fidelity conversion via Microsoft Word COM automation (100% exact layout, margins, tables, pagination)
    if (process.platform === "win32") {
      try {
        finalPdfBuffer = await convertWithWord(ext, rawBuffer);
        converted = true;
        logger.info(`⚡ Exact Microsoft Word COM layout conversion succeeded for "${rawFilename}".`);
      } catch (comErr) {
        logger.debug("Microsoft Word COM conversion not available, trying next fallback:", { error: String(comErr) });
      }
    }

    // 2. High-fidelity conversion via LibreOffice headless (if installed)
    if (!converted) {
      try {
        finalPdfBuffer = await convertWithLibreOffice(ext, rawBuffer);
        converted = true;
        logger.info(`⚡ LibreOffice headless conversion succeeded for "${rawFilename}".`);
      } catch (loErr) {
        logger.debug("LibreOffice conversion not available, trying next fallback:", { error: String(loErr) });
      }
    }

    // 3. Pure JS fallback via enhanced Mammoth block parser (preserves headings, tables, lists, code blocks, images)
    if (!converted) {
      try {
        const htmlResult = await mammoth.convertToHtml({ buffer: rawBuffer });
        const html = htmlResult.value ?? "";
        finalPdfBuffer = await renderDocxHtmlToPdf(html, rawFilename);
        converted = true;
        logger.info(`Rendered Word document via enhanced Mammoth block parser for "${rawFilename}".`);
      } catch (mammothErr) {
        logger.error("All Word conversion strategies failed:", { error: mammothErr });
        throw new Error(
          `Could not convert "${rawFilename}" to PDF. Please export your Word file as a PDF and send again.`,
        );
      }
    }

    const pdf = await PDFDocument.load(finalPdfBuffer, { ignoreEncryption: true });
    pageCount = pdf.getPageCount();
  }

  // Extract or render page 1 thumbnail from converted document PDF if not already set
  if (!previewBuffer && finalPdfBuffer.length > 0) {
    try {
      const rendered = await renderPdfFirstPage(finalPdfBuffer, 800);
      if (rendered?.buffer) {
        previewBuffer = rendered.buffer;
      }
    } catch (err) {
      logger.warn(`Failed to render PDF page 1 preview for "${rawFilename}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Atomic write to local SSD cache (prevent partial reads during write)
  const tmpPath = `${cachedPdfPath}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, finalPdfBuffer);
  fs.renameSync(tmpPath, cachedPdfPath);

  logger.info(
    `Cached document "${rawFilename}" locally as doc_${documentId}.pdf (${pageCount} pages, ${(finalPdfBuffer.length / 1024 / 1024).toFixed(1)} MB)`,
  );

  let previewMime = "image/jpeg";
  if (previewBuffer) {
    if (previewBuffer.subarray(0, 4).toString("hex") === "89504e47") {
      previewMime = "image/png";
    } else if (previewBuffer.subarray(0, 4).toString("hex").startsWith("52494646")) {
      previewMime = "image/webp";
    }
  }

  return {
    id: documentId,
    filename: rawFilename,
    cachedPdfPath,
    pageCount,
    sizeBytes: finalPdfBuffer.length,
    previewBase64: previewBuffer ? `data:${previewMime};base64,${previewBuffer.toString("base64")}` : undefined,
  };
}

/**
 * Converts a Word document directly to PDF using native Microsoft Word COM automation.
 * This guarantees 100% pixel-perfect layout, tables, pagination, margins, and typography.
 */
async function convertWithWord(extension: string, bytes: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") {
    throw new Error("Word COM conversion is only available on Windows.");
  }
  return officeProcessSemaphore.run(async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "printiva-word-"));
    try {
      const input = path.join(directory, `source${extension}`);
      const output = path.join(directory, "source.pdf");
      fs.writeFileSync(input, bytes);

      const script = `
$word = $null
$doc = $null
try {
  Unblock-File '${input.replace(/'/g, "''")}'
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $word.AutomationSecurity = 3
  $doc = $word.Documents.Open('${input.replace(/'/g, "''")}', $false, $true, $false)
  $doc.SaveAs2([ref]'${output.replace(/'/g, "''")}', [ref]17)
  $doc.Close([ref]$false)
  $word.Quit([ref]$false)
} catch {
  if ($doc) { $doc.Close([ref]$false) }
  if ($word) { $word.Quit([ref]$false) }
  throw $_.Exception.Message
} finally {
  if ($doc) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) | Out-Null }
  if ($word) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null }
  [System.GC]::Collect()
  [System.GC]::WaitForPendingFinalizers()
}
`;
      await runOfficeComScript("WINWORD.EXE", script);

      if (!fs.existsSync(output)) {
        throw new Error("Word COM conversion did not produce output PDF.");
      }
      return fs.readFileSync(output);
    } finally {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });
}

/**
 * Converts a PowerPoint presentation directly to PDF using native Microsoft PowerPoint COM automation.
 */
async function convertWithPowerPoint(extension: string, bytes: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") {
    throw new Error("PowerPoint COM conversion is only available on Windows.");
  }
  return officeProcessSemaphore.run(async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "printiva-ppt-"));
    try {
      const input = path.join(directory, `source${extension}`);
      const output = path.join(directory, "source.pdf");
      fs.writeFileSync(input, bytes);

      const script = `
$ppt = $null
$pres = $null
try {
  Unblock-File '${input.replace(/'/g, "''")}'
  $ppt = New-Object -ComObject PowerPoint.Application
  $ppt.DisplayAlerts = 1
  $ppt.AutomationSecurity = 3
  $ppt.WindowState = 2
  $pres = $ppt.Presentations.Open('${input.replace(/'/g, "''")}', -1, 0, 0)
  $pres.SaveAs('${output.replace(/'/g, "''")}', 32)
  $pres.Close()
  $ppt.Quit()
} catch {
  if ($pres) { $pres.Close() }
  if ($ppt) { $ppt.Quit() }
  throw $_.Exception.Message
} finally {
  if ($pres) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) | Out-Null }
  if ($ppt) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null }
  [System.GC]::Collect()
  [System.GC]::WaitForPendingFinalizers()
}
`;
      await runOfficeComScript("POWERPNT.EXE", script);

      if (!fs.existsSync(output)) {
        throw new Error("PowerPoint COM conversion did not produce output PDF.");
      }
      return fs.readFileSync(output);
    } finally {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });
}

/**
 * Converts an Excel spreadsheet directly to PDF using native Microsoft Excel COM automation.
 */
async function convertWithExcel(extension: string, bytes: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") {
    throw new Error("Excel COM conversion is only available on Windows.");
  }
  return officeProcessSemaphore.run(async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "printiva-excel-"));
    try {
      const input = path.join(directory, `source${extension}`);
      const output = path.join(directory, "source.pdf");
      fs.writeFileSync(input, bytes);

      const script = `
$excel = $null
$wb = $null
try {
  Unblock-File '${input.replace(/'/g, "''")}'
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.AskToUpdateLinks = $false
  $excel.AlertBeforeOverwriting = $false
  $excel.AutomationSecurity = 3
  $wb = $excel.Workbooks.Open('${input.replace(/'/g, "''")}', [Type]::Missing, $true)
  $wb.ExportAsFixedFormat(0, '${output.replace(/'/g, "''")}')
  $wb.Close($false)
  $excel.Quit()
} catch {
  if ($wb) { $wb.Close($false) }
  if ($excel) { $excel.Quit() }
  throw $_.Exception.Message
} finally {
  if ($wb) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) | Out-Null }
  if ($excel) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel) | Out-Null }
  [System.GC]::Collect()
  [System.GC]::WaitForPendingFinalizers()
}
`;
      await runOfficeComScript("EXCEL.EXE", script);

      if (!fs.existsSync(output)) {
        throw new Error("Excel COM conversion did not produce output PDF.");
      }
      return fs.readFileSync(output);
    } finally {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });
}

/**
 * Locates LibreOffice executable path across common Windows locations.
 */
function getLibreOfficePath(): string | null {
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
      "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
      process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, "Programs", "LibreOffice", "program", "soffice.exe")
        : "",
      process.env.PROGRAMFILES ? path.join(process.env.PROGRAMFILES, "LibreOffice", "program", "soffice.exe") : "",
      process.env["PROGRAMFILES(X86)"]
        ? path.join(process.env["PROGRAMFILES(X86)"], "LibreOffice", "program", "soffice.exe")
        : "",
    ].filter(Boolean);

    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

/**
 * Converts an Office file to PDF using headless LibreOffice if available.
 */
async function convertWithLibreOffice(extension: string, bytes: Buffer): Promise<Buffer> {
  const executable = getLibreOfficePath();
  if (!executable) {
    throw new Error("LibreOffice not found.");
  }
  return officeProcessSemaphore.run(async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "printiva-lo-"));
    try {
      const input = path.join(directory, `source${extension}`);
      fs.writeFileSync(input, bytes);
      const profile = path.join(directory, "lo-profile");
      fs.mkdirSync(profile, { recursive: true });
      await execute(
        executable,
        [
          `-env:UserInstallation=${pathToFileURL(profile).href}`,
          "--headless",
          "--nologo",
          "--nodefault",
          "--norestore",
          "--convert-to",
          "pdf",
          "--outdir",
          directory,
          input,
        ],
        { timeout: 60000, windowsHide: true, maxBuffer: 1024 * 1024 },
      );
      const output = path.join(directory, "source.pdf");
      if (!fs.existsSync(output)) {
        throw new Error("LibreOffice conversion did not produce output PDF.");
      }
      return fs.readFileSync(output);
    } finally {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });
}

/**
 * Replaces non-printable or unsupported PDF font characters with safe ASCII equivalents.
 */
function sanitizeForPdf(rawStr: string): string {
  let str = rawStr;
  const charMap: Record<string, string> = {
    "\u2018": "'",
    "\u2019": "'",
    "\u201C": '"',
    "\u201D": '"',
    "\u2014": " - ",
    "\u2013": "-",
    "\u2026": "...",
    "\u2022": "*",
    "\u00A0": " ",
  };

  for (const [key, val] of Object.entries(charMap)) {
    if (str.includes(key)) {
      str = str.split(key).join(val);
    }
  }

  str = str.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

  const safeChars: string[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 32 && code <= 126) {
      safeChars.push(str[i]);
    } else if (code === 10 || code === 13) {
      safeChars.push("\n");
    } else if (code >= 160 && code <= 255) {
      safeChars.push(str[i]);
    } else {
      safeChars.push(" ");
    }
  }

  return safeChars.join("");
}

interface DocxBlock {
  type: "heading" | "paragraph" | "list_item" | "table_row" | "image" | "divider" | "code_block";
  level?: number;
  text?: string;
  imageBase64?: string;
  imageMime?: string;
}

/**
 * Parses Mammoth HTML output into an ordered array of renderable document blocks.
 * Retains headings, paragraphs, lists, tables, images, dividers, and code blocks.
 */
function parseMammothHtml(html: string): DocxBlock[] {
  const blocks: DocxBlock[] = [];
  const tagRegex =
    /<(h[1-6]|p|li|tr|hr|pre|code|blockquote|div)([^>]*)>([\s\S]*?)<\/\1>|<img\s+([^>]*)\/?>|<hr\s*\/?>/gi;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(html)) !== null) {
    if (match[0].toLowerCase().startsWith("<img")) {
      const srcMatch = match[0].match(/src\s*=\s*["']data:image\/([^;]+);base64,([^"']+)["']/i);
      if (srcMatch) {
        blocks.push({
          type: "image",
          imageMime: srcMatch[1].toLowerCase(),
          imageBase64: srcMatch[2],
        });
      }
      continue;
    }

    if (match[0].toLowerCase().startsWith("<hr")) {
      blocks.push({ type: "divider" });
      continue;
    }

    const tagName = (match[1] || "").toLowerCase();
    const innerHtml = match[3] || "";

    const imgMatches = [
      ...innerHtml.matchAll(/<img\s+[^>]*src\s*=\s*["']data:image\/([^;]+);base64,([^"']+)["'][^>]*\/?>/gi),
    ];
    for (const img of imgMatches) {
      blocks.push({
        type: "image",
        imageMime: img[1].toLowerCase(),
        imageBase64: img[2],
      });
    }

    const text = innerHtml
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .trim();

    if (!text && imgMatches.length > 0) {
      continue;
    }

    if (tagName.startsWith("h")) {
      const level = parseInt(tagName[1], 10) || 1;
      blocks.push({ type: "heading", level, text });
    } else if (tagName === "li") {
      blocks.push({ type: "list_item", text });
    } else if (tagName === "pre" || tagName === "code") {
      if (text) {
        blocks.push({ type: "code_block", text });
      }
    } else if (tagName === "tr") {
      const cellText = innerHtml
        .replace(/<\/td>\s*<td[^>]*>/gi, "\t")
        .replace(/<\/th>\s*<th[^>]*>/gi, "\t")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (cellText) {
        blocks.push({ type: "table_row", text: cellText });
      }
    } else {
      if (text) {
        blocks.push({ type: "paragraph", text });
      }
    }
  }

  return blocks;
}

/**
 * Word-wraps text into lines that fit within a specified point width.
 */
function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  const rawParagraphs = text.split(/\r?\n/);

  for (const para of rawParagraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }

    const tokens = para.match(/\S+|\s+/g) || [];
    let currentLine = "";

    for (const token of tokens) {
      const testLine = currentLine + token;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(testLine, fontSize);
      } catch {
        width = testLine.length * (fontSize * 0.55);
      }

      if (width <= maxWidth) {
        currentLine = testLine;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = "";
        }

        if (/^\s+$/.test(token)) {
          continue;
        }

        let tokenWidth = 0;
        try {
          tokenWidth = font.widthOfTextAtSize(token, fontSize);
        } catch {
          tokenWidth = token.length * (fontSize * 0.55);
        }

        if (tokenWidth > maxWidth) {
          let chunk = "";
          for (const char of token) {
            const testChunk = chunk + char;
            let chunkW = 0;
            try {
              chunkW = font.widthOfTextAtSize(testChunk, fontSize);
            } catch {
              chunkW = testChunk.length * (fontSize * 0.55);
            }
            if (chunkW <= maxWidth) {
              chunk = testChunk;
            } else {
              if (chunk) lines.push(chunk);
              chunk = char;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = token;
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

/**
 * Renders DOCX HTML content (with headings, paragraphs, lists, tables, and images) into a paginated A4 PDF.
 */
async function renderDocxHtmlToPdf(html: string, filename: string): Promise<Buffer> {
  if (needsUnicodePdfRenderer(html) || needsUnicodePdfRenderer(filename)) {
    const unicodePdf = await renderUnicodeDocxHtmlToPdf(html, filename);
    if (unicodePdf) return unicodePdf;
  }
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const monoFont = await pdfDoc.embedFont(StandardFonts.Courier);

  const a4Width = 595.28;
  const a4Height = 841.89;
  const margin = 45;
  const contentWidth = a4Width - margin * 2;
  const topMargin = 50;
  const bottomMargin = 45;

  const blocks = parseMammothHtml(html);

  if (blocks.length === 0) {
    const rawClean = sanitizeForPdf(html.replace(/<[^>]+>/g, " ").trim());
    if (rawClean) {
      blocks.push({ type: "paragraph", text: rawClean });
    } else {
      blocks.push({
        type: "paragraph",
        text: `[${filename}]\n\nThis document has been accepted for printing.`,
      });
    }
  }

  let currentPage = pdfDoc.addPage([a4Width, a4Height]);
  let currentY = a4Height - topMargin;

  function ensureSpace(requiredHeight: number): PDFPage {
    if (currentY - requiredHeight < bottomMargin) {
      currentPage = pdfDoc.addPage([a4Width, a4Height]);
      currentY = a4Height - topMargin;
    }
    return currentPage;
  }

  for (const block of blocks) {
    if (block.type === "heading") {
      const level = block.level || 1;
      const fontSize = level === 1 ? 15 : level === 2 ? 13 : 11.5;
      const lineHeight = fontSize + 5;
      const headingText = sanitizeForPdf(block.text || "");
      const wrapped = wrapText(headingText, boldFont, fontSize, contentWidth);

      currentY -= 6;
      for (const line of wrapped) {
        ensureSpace(lineHeight);
        currentPage.drawText(line, {
          x: margin,
          y: currentY - fontSize,
          size: fontSize,
          font: boldFont,
          color: rgb(0.12, 0.12, 0.15),
        });
        currentY -= lineHeight;
      }
      currentY -= 4;
    } else if (block.type === "paragraph") {
      const fontSize = 10.5;
      const lineHeight = 15;
      const paragraphText = sanitizeForPdf(block.text || "");
      const wrapped = wrapText(paragraphText, font, fontSize, contentWidth);

      for (const line of wrapped) {
        if (!line.trim()) {
          currentY -= 6;
          continue;
        }
        ensureSpace(lineHeight);
        currentPage.drawText(line, {
          x: margin,
          y: currentY - fontSize,
          size: fontSize,
          font,
          color: rgb(0.15, 0.15, 0.15),
        });
        currentY -= lineHeight;
      }
      currentY -= 4;
    } else if (block.type === "list_item") {
      const fontSize = 10.5;
      const lineHeight = 15;
      const itemText = sanitizeForPdf(block.text || "");
      const indent = 15;
      const wrapped = wrapText(itemText, font, fontSize, contentWidth - indent);

      for (let i = 0; i < wrapped.length; i++) {
        const line = wrapped[i];
        ensureSpace(lineHeight);
        if (i === 0) {
          currentPage.drawText("*", {
            x: margin + 3,
            y: currentY - fontSize,
            size: fontSize,
            font: boldFont,
            color: rgb(0.2, 0.4, 0.8),
          });
        }
        currentPage.drawText(line, {
          x: margin + indent,
          y: currentY - fontSize,
          size: fontSize,
          font,
          color: rgb(0.15, 0.15, 0.15),
        });
        currentY -= lineHeight;
      }
    } else if (block.type === "table_row") {
      const fontSize = 10;
      const lineHeight = 14;
      const rowText = sanitizeForPdf(block.text || "");
      const wrapped = wrapText(rowText, font, fontSize, contentWidth);

      for (const line of wrapped) {
        ensureSpace(lineHeight);
        currentPage.drawText(line, {
          x: margin + 6,
          y: currentY - fontSize,
          size: fontSize,
          font,
          color: rgb(0.2, 0.2, 0.2),
        });
        currentY -= lineHeight;
      }
    } else if (block.type === "code_block") {
      const fontSize = 9;
      const lineHeight = 13;
      const codeText = sanitizeForPdf(block.text || "");
      const wrapped = wrapText(codeText, monoFont, fontSize, contentWidth - 12);

      currentY -= 4;
      for (const line of wrapped) {
        ensureSpace(lineHeight);
        currentPage.drawText(line, {
          x: margin + 6,
          y: currentY - fontSize,
          size: fontSize,
          font: monoFont,
          color: rgb(0.12, 0.18, 0.28),
        });
        currentY -= lineHeight;
      }
      currentY -= 4;
    } else if (block.type === "divider") {
      ensureSpace(12);
      currentPage.drawLine({
        start: { x: margin, y: currentY - 6 },
        end: { x: a4Width - margin, y: currentY - 6 },
        thickness: 0.75,
        color: rgb(0.8, 0.8, 0.85),
      });
      currentY -= 12;
    } else if (block.type === "image" && block.imageBase64) {
      try {
        const imgBuffer = Buffer.from(block.imageBase64, "base64");
        const sharpFn = getSharp();
        let pngBuffer: Buffer;
        if (sharpFn) {
          pngBuffer = await sharpFn(imgBuffer, { limitInputPixels: 268402689 })
            .rotate()
            .flatten({ background: "white" })
            .png()
            .toBuffer();
        } else {
          pngBuffer = imgBuffer;
        }

        let embeddedImage;
        try {
          embeddedImage = await pdfDoc.embedPng(pngBuffer);
        } catch {
          embeddedImage = await pdfDoc.embedJpg(pngBuffer);
        }
        const maxImgWidth = contentWidth;
        const maxImgHeight = 350;
        const scale = Math.min(maxImgWidth / embeddedImage.width, maxImgHeight / embeddedImage.height, 1);
        const renderWidth = embeddedImage.width * scale;
        const renderHeight = embeddedImage.height * scale;

        ensureSpace(renderHeight + 10);
        const imgX = margin + (contentWidth - renderWidth) / 2;
        currentPage.drawImage(embeddedImage, {
          x: imgX,
          y: currentY - renderHeight,
          width: renderWidth,
          height: renderHeight,
        });
        currentY -= renderHeight + 10;
      } catch {
        // Continue if embedded image is unreadable
      }
    }
  }

  return Buffer.from(await pdfDoc.save());
}

/**
 * Renders plain text, CSV, logs, or code into a paginated A4 PDF.
 * Uses Courier for monospace code/data/csv alignment, and Helvetica for prose/markdown notes.
 * Formats clean headers, page numbers, and footers.
 */
async function renderTextToPdf(textContent: string, filename: string): Promise<Buffer> {
  if (needsUnicodePdfRenderer(textContent) || needsUnicodePdfRenderer(filename)) {
    const unicodePdf = await renderUnicodeTextToPdf(textContent, filename);
    if (unicodePdf) return unicodePdf;
  }
  const pdfDoc = await PDFDocument.create();
  const ext = path.extname(filename).toLowerCase();
  const isMono =
    [
      ".csv",
      ".tsv",
      ".log",
      ".json",
      ".sql",
      ".py",
      ".js",
      ".ts",
      ".sh",
      ".xml",
      ".html",
      ".css",
      ".yaml",
      ".yml",
    ].includes(ext) || ext === "";

  const font = await pdfDoc.embedFont(isMono ? StandardFonts.Courier : StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(isMono ? StandardFonts.CourierBold : StandardFonts.HelveticaBold);

  const a4Width = 595.28;
  const a4Height = 841.89;
  const margin = 40;
  const contentWidth = a4Width - margin * 2;
  const fontSize = isMono ? 9.5 : 10.5;
  const lineHeight = isMono ? 13 : 15;
  const topMargin = 50;
  const bottomMargin = 40;
  const linesPerPage = Math.floor((a4Height - topMargin - bottomMargin) / lineHeight);

  // Expand tabs to 4 spaces to preserve column alignments
  const expanded = textContent.replace(/\t/g, "    ");
  const sanitized = sanitizeForPdf(expanded);
  const wrappedLines = wrapText(sanitized, font, fontSize, contentWidth);

  const totalPages = Math.max(1, Math.ceil(wrappedLines.length / linesPerPage));
  const cleanHeaderName = sanitizeForPdf(path.basename(filename)).slice(0, 50);

  for (let p = 0; p < totalPages; p++) {
    const page = pdfDoc.addPage([a4Width, a4Height]);

    // Header
    page.drawText(cleanHeaderName, {
      x: margin,
      y: a4Height - 28,
      size: 8,
      font: boldFont,
      color: rgb(0.35, 0.35, 0.4),
    });
    page.drawText(`Page ${p + 1} of ${totalPages}`, {
      x: a4Width - margin - 55,
      y: a4Height - 28,
      size: 8,
      font,
      color: rgb(0.45, 0.45, 0.5),
    });
    page.drawLine({
      start: { x: margin, y: a4Height - 34 },
      end: { x: a4Width - margin, y: a4Height - 34 },
      thickness: 0.5,
      color: rgb(0.85, 0.85, 0.88),
    });

    // Content lines
    const startIdx = p * linesPerPage;
    const endIdx = Math.min(startIdx + linesPerPage, wrappedLines.length);
    let currentY = a4Height - topMargin;
    for (let i = startIdx; i < endIdx; i++) {
      const line = wrappedLines[i];
      if (line) {
        page.drawText(line, {
          x: margin,
          y: currentY - fontSize,
          size: fontSize,
          font,
          color: rgb(0.12, 0.12, 0.15),
        });
      }
      currentY -= lineHeight;
    }

    // Footer
    page.drawText("Printed with PrintSathi", {
      x: margin,
      y: 20,
      size: 7.5,
      font,
      color: rgb(0.6, 0.6, 0.65),
    });
  }

  return Buffer.from(await pdfDoc.save());
}

