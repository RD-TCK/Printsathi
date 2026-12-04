import "server-only";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PDFDocument, StandardFonts, rgb, PDFPage, PDFFont } from "pdf-lib";
import sharp from "sharp";

import mammoth from "mammoth";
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
const officeExtensions = new Set([
  ".doc",
  ".docx",
  ".odt",
  ".rtf",
  ".ppt",
  ".pptx",
  ".odp",
  ".xls",
  ".xlsx",
  ".ods",
  ".txt",
  ".csv",
  ".md",
]);
const textExtensions = new Set([
  ".txt",
  ".csv",
  ".tsv",
  ".md",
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
]);
const imageExtensions = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".tif",
  ".tiff",
  ".heic",
  ".heif",
  ".avif",
  ".svg",
]);

export type NormalizedDocumentResult = {
  bytes: Buffer;
  pageCount: number;
  filename: string;
  previewImage?: Buffer;
  previewMime?: string;
};

export interface DocumentInputSource {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export async function normalizeDocument(file: DocumentInputSource): Promise<NormalizedDocumentResult> {
  const extension = path.extname(file.name).toLowerCase();
  let bytes: Buffer = Buffer.from(await file.arrayBuffer());
  let previewImage: Buffer | undefined;
  let previewMime: string | undefined;

  if (imageExtensions.has(extension)) {
    const isJpeg = extension === ".jpg" || extension === ".jpeg";
    const isPng = extension === ".png";

    const pdf = await PDFDocument.create();
    let embeddedImage;

    if (isJpeg) {
      try {
        const meta = await sharp(bytes, { limitInputPixels: 268402689 }).metadata();
        // If the JPEG has EXIF orientation (e.g. mobile photo) or non-sRGB (e.g. CMYK) profile, process via Sharp
        if ((meta.orientation && meta.orientation > 1) || (meta.space && meta.space !== "srgb" && meta.space !== "rgb")) {
          throw new Error("Requires EXIF/sRGB normalization");
        }
        // Fast-path: Directly embed raw upright JPEG bytes into PDF in ~10ms without heavy Sharp re-encoding
        embeddedImage = await pdf.embedJpg(bytes);
        if (bytes.length <= 2.5 * 1024 * 1024) {
          previewImage = bytes;
        } else {
          previewImage = await sharp(bytes, { limitInputPixels: 268402689 })
            .resize({ width: 900, height: 1200, fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 75 })
            .toBuffer();
        }
        previewMime = "image/jpeg";
      } catch {
        // Fallback to Sharp pipeline if raw embedding fails, EXIF orientation is present, or CMYK
        const baseSharp = sharp(bytes, { limitInputPixels: 268402689 })
          .rotate()
          .toColorspace("srgb")
          .flatten({ background: "white" });
        const [processedJpeg, previewBuf] = await Promise.all([
          baseSharp.clone().jpeg({ quality: 95 }).toBuffer(),
          baseSharp
            .clone()
            .resize({ width: 900, height: 1200, fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 75 })
            .toBuffer(),
        ]);
        embeddedImage = await pdf.embedJpg(processedJpeg);
        previewImage = previewBuf;
        previewMime = "image/jpeg";
      }
    } else if (isPng) {
      try {
        const meta = await sharp(bytes, { limitInputPixels: 268402689 }).metadata();
        if ((meta.orientation && meta.orientation > 1) || meta.hasAlpha) {
          throw new Error("Requires Sharp normalization");
        }
        // Fast-path: Directly embed opaque PNG bytes into PDF in ~10ms
        embeddedImage = await pdf.embedPng(bytes);
        if (bytes.length <= 2.5 * 1024 * 1024) {
          previewImage = bytes;
          previewMime = "image/png";
        } else {
          previewImage = await sharp(bytes, { limitInputPixels: 268402689 })
            .resize({ width: 900, height: 1200, fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 75 })
            .toBuffer();
          previewMime = "image/jpeg";
        }
      } catch {
        const baseSharp = sharp(bytes, { limitInputPixels: 268402689 })
          .rotate()
          .toColorspace("srgb")
          .flatten({ background: "white" });
        const [processedPng, previewBuf] = await Promise.all([
          baseSharp.clone().png().toBuffer(),
          baseSharp
            .clone()
            .resize({ width: 900, height: 1200, fit: "inside", withoutEnlargement: true })
            .jpeg({ quality: 75 })
            .toBuffer(),
        ]);
        embeddedImage = await pdf.embedPng(processedPng);
        previewImage = previewBuf;
        previewMime = "image/jpeg";
      }
    } else {
      // Other formats (HEIC, HEIF, AVIF, WebP, GIF, BMP, TIFF, SVG) -> flatten on white & lossless PNG for PDF
      const baseSharp = sharp(bytes, { limitInputPixels: 268402689 })
        .rotate()
        .toColorspace("srgb");
      const flattenedSharp = baseSharp.clone().flatten({ background: "white" });
      const [processedPng, previewBuf] = await Promise.all([
        flattenedSharp.clone().png().toBuffer(),
        flattenedSharp
          .clone()
          .resize({ width: 900, height: 1200, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 75 })
          .toBuffer(),
      ]);
      embeddedImage = await pdf.embedPng(processedPng);
      previewImage = previewBuf;
      previewMime = "image/jpeg";
    }

    const isLandscape = embeddedImage.width > embeddedImage.height * 1.15;
    const pageWidth = isLandscape ? 841.89 : 595.28;
    const pageHeight = isLandscape ? 595.28 : 841.89;
    const margin = 36;
    const contentW = pageWidth - margin * 2;
    const contentH = pageHeight - margin * 2;

    const page = pdf.addPage([pageWidth, pageHeight]);
    const scale = Math.min(contentW / embeddedImage.width, contentH / embeddedImage.height);
    const width = embeddedImage.width * scale;
    const height = embeddedImage.height * scale;
    page.drawImage(embeddedImage, { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height });
    bytes = Buffer.from(await pdf.save());
    return { bytes, pageCount: 1, filename: file.name, previewImage, previewMime };
  } else if (extension === ".docx" || extension === ".doc" || extension === ".rtf") {
    // 1. High-fidelity conversion via Microsoft Word COM (preserves exact layout, fonts, margins, tables, pagination)
    let converted = false;
    if (process.platform === "win32") {
      try {
        bytes = Buffer.from(await convertWithWord(extension, bytes));
        converted = true;
      } catch {
        // Fall back to LibreOffice or pure JS Mammoth pipeline
      }
    }

    // 2. High-fidelity conversion via LibreOffice
    if (!converted) {
      try {
        bytes = Buffer.from(await convertWithLibreOffice(file, extension, bytes));
        converted = true;
      } catch {
        // 3. LibreOffice not available or failed — fall back to pure JS mammoth pipeline
      }
    }

    if (!converted) {
      try {
        const htmlResult = await mammoth.convertToHtml({ buffer: bytes });
        const html = htmlResult.value ?? "";

        bytes = Buffer.from(await renderDocxHtmlToPdf(html, file.name));
        converted = true;
      } catch {
        throw new Error(
          `Could not convert "${file.name}" to PDF. Please export your Word document as a PDF and upload the PDF file instead.`,
        );
      }
    }
  } else if (textExtensions.has(extension)) {
    // Plain text, CSV, Markdown — render directly without needing LibreOffice
    const textContent = bytes.toString("utf-8");
    bytes = Buffer.from(await renderTextToPdf(textContent, file.name));
  } else if (officeExtensions.has(extension)) {
    // .odt, .ppt, .pptx, .xls, .xlsx, .ods, .rtf — use LibreOffice or native COM on Windows
    let converted = false;
    if (process.platform === "win32") {
      if (extension === ".pptx" || extension === ".ppt") {
        try {
          bytes = Buffer.from(await convertWithPowerPoint(extension, bytes));
          converted = true;
        } catch {
          // Fall back to LibreOffice
        }
      } else if (extension === ".xlsx" || extension === ".xls") {
        try {
          bytes = Buffer.from(await convertWithExcel(extension, bytes));
          converted = true;
        } catch {
          // Fall back to LibreOffice
        }
      }
    }
    if (!converted) {
      bytes = Buffer.from(await convertWithLibreOffice(file, extension, bytes));
    }
  } else if (extension !== ".pdf") {
    throw new Error(
      `${file.name}: unsupported file type. Upload a PDF, image (JPG/PNG), Word document (.docx), PowerPoint, Excel, or plain text file.`,
    );
  } else {
    const header = bytes.subarray(0, 1024).toString("latin1");
    if (!header.includes("%PDF-")) {
      throw new Error(`"${file.name}" is damaged or unreadable. Please check the file and re-upload.`);
    }
  }

  if (bytes.length > 50 * 1024 * 1024) {
    throw new Error(`${file.name}: converted PDF exceeds 50 MB.`);
  }

  // Fast PDF Page Count Extraction without deep AST parsing
  const pageCount = await countPdfPages(bytes, file.name);
  if (pageCount < 1 || pageCount > 2000) {
    throw new Error(`${file.name} must contain between 1 and 2,000 pages.`);
  }

  // Generate crisp first-page JPEG preview for PDFs, Word docs, PowerPoint, Excel, text
  if (!previewImage) {
    try {
      const rendered = await renderPdfFirstPage(bytes, 900);
      if (rendered?.buffer) {
        previewImage = rendered.buffer;
        previewMime = rendered.mimeType;
      }
    } catch (err) {
      console.warn(`[normalizeDocument] Could not render first-page preview for ${file.name}:`, err);
    }
  }

  return { bytes, pageCount, filename: file.name, previewImage, previewMime };
}

/**
 * Locate LibreOffice executable path across common Windows & Linux locations.
 */
function getLibreOfficePath(): string {
  if (process.env.LIBREOFFICE_PATH) {
    return process.env.LIBREOFFICE_PATH;
  }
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
      if (existsSync(p)) return p;
    }
    return "soffice.exe";
  }
  return "libreoffice";
}

/**
 * Ultra-fast PDF page count extraction.
 * First inspects the document structure directly (<1ms), then falls back to pdf-lib.
 */
async function countPdfPages(bytes: Buffer, filename: string): Promise<number> {
  const text = bytes.toString("latin1");

  // Check PDF magic header and password protection / encryption
  const headerSlice = text.slice(0, 1024);
  if (!headerSlice.includes("%PDF-")) {
    throw new Error(`"${filename}" is damaged or unreadable. Please check the file and re-upload.`);
  }

  // 1. Always inspect with pdf-lib for moderately sized PDFs (<15 MB) so nested /Pages trees,
  // incremental updates, and /Encrypt flags are resolved authoritatively.
  if (bytes.length <= 15 * 1024 * 1024) {
    try {
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
      if (pdf.isEncrypted) {
        throw new Error(`"${filename}" is password-protected. Please unlock or remove the password before uploading.`);
      }
      return pdf.getPageCount();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("password") || msg.includes("encrypted") || msg.includes("Encrypted") || msg.includes("password-protected")) {
        throw new Error(`"${filename}" is password-protected. Please unlock or remove the password before uploading.`);
      }
      if (!text.includes("/Type")) {
        throw new Error(`"${filename}" is damaged or unreadable. Please check the file and re-upload.`);
      }
    }
  }

  // 2. Fallback for very large PDFs (>15 MB): verify encryption first, then parse root /Pages /Count
  if (text.includes("/Encrypt")) {
    try {
      const testDoc = await PDFDocument.load(bytes, { ignoreEncryption: false });
      if (testDoc.isEncrypted) {
        throw new Error(`"${filename}" is password-protected. Please unlock or remove the password before uploading.`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("password") || msg.includes("encrypted") || msg.includes("Encrypted") || msg.includes("password-protected")) {
        throw new Error(`"${filename}" is password-protected. Please unlock or remove the password before uploading.`);
      }
    }
  }

  try {
    const pagesTreeMatches = Array.from(text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,400}?\/Count\s+(\d+)/g));
    if (pagesTreeMatches.length === 1 && pagesTreeMatches[0][1]) {
      const count = parseInt(pagesTreeMatches[0][1], 10);
      if (count > 0 && count <= 2000) {
        return count;
      }
    }
  } catch {
    // Fall through to PDFDocument loader
  }

  try {
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false });
    if (pdf.isEncrypted) {
      throw new Error(`"${filename}" is password-protected. Please unlock or remove the password before uploading.`);
    }
    return pdf.getPageCount();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("password") || msg.includes("encrypted") || msg.includes("Encrypted") || msg.includes("password-protected")) {
      throw new Error(`"${filename}" is password-protected. Please unlock or remove the password before uploading.`);
    }
    throw new Error(`"${filename}" is damaged or unreadable. Please check the file and re-upload.`);
  }
}

/**
 * Converts a Word/Office file to PDF using LibreOffice (headless).
 * Requires LibreOffice installed on the server, or LIBREOFFICE_PATH env var set.
 */
async function convertWithLibreOffice(file: { name: string }, extension: string, bytes: Buffer): Promise<Buffer> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printiva-convert-"));
  try {
    const inputExt = extension === ".md" ? ".txt" : extension;
    const input = path.join(directory, `source${inputExt}`);
    await fs.writeFile(input, bytes);
    const profile = path.join(directory, "profile");
    await fs.mkdir(path.join(profile, "user"), { recursive: true });
    await fs.writeFile(
      path.join(profile, "user", "registrymodifications.xcu"),
      '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>',
    );
    const executable = getLibreOfficePath();
    try {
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
      return await fs.readFile(path.join(directory, "source.pdf"));
    } catch {
      throw new Error(
        `Could not convert "${file.name}" to PDF. Please export your document as a PDF in Word/PowerPoint/Excel and upload the PDF file instead. Password-protected files are not supported.`,
      );
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Converts a Word/Office document (.docx, .doc, .rtf) directly to PDF using
 * native Microsoft Word COM automation when running on Windows.
 * This guarantees 100% identical layout, full pages, images, and fonts without
 * dropping code blocks or tables.
 */
async function convertWithWord(extension: string, bytes: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") {
    throw new Error("Word COM conversion is only available on Windows.");
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printiva-word-"));
  try {
    const input = path.join(directory, `source${extension}`);
    const output = path.join(directory, "source.pdf");
    await fs.writeFile(input, bytes);

    const script = `
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open('${input.replace(/'/g, "''")}', $false, $true)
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

    if (!existsSync(output)) {
      throw new Error("Word conversion did not produce output PDF.");
    }
    return await fs.readFile(output);
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Converts a PowerPoint presentation directly to PDF using native Microsoft PowerPoint COM automation.
 */
async function convertWithPowerPoint(extension: string, bytes: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") {
    throw new Error("PowerPoint COM conversion is only available on Windows.");
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printiva-ppt-"));
  try {
    const input = path.join(directory, `source${extension}`);
    const output = path.join(directory, "source.pdf");
    await fs.writeFile(input, bytes);

    const script = `
$ppt = $null
$pres = $null
try {
  $ppt = New-Object -ComObject PowerPoint.Application
  $pres = $ppt.Presentations.Open('${input.replace(/'/g, "''")}', [Microsoft.Office.Core.MsoTriState]::msoTrue, [Microsoft.Office.Core.MsoTriState]::msoFalse, [Microsoft.Office.Core.MsoTriState]::msoFalse)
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

    if (!existsSync(output)) {
      throw new Error("PowerPoint COM conversion did not produce output PDF.");
    }
    return await fs.readFile(output);
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Converts an Excel spreadsheet directly to PDF using native Microsoft Excel COM automation.
 */
async function convertWithExcel(extension: string, bytes: Buffer): Promise<Buffer> {
  if (process.platform !== "win32") {
    throw new Error("Excel COM conversion is only available on Windows.");
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printiva-excel-"));
  try {
    const input = path.join(directory, `source${extension}`);
    const output = path.join(directory, "source.pdf");
    await fs.writeFile(input, bytes);

    const script = `
$excel = $null
$wb = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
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

    if (!existsSync(output)) {
      throw new Error("Excel COM conversion did not produce output PDF.");
    }
    return await fs.readFile(output);
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Decodes all HTML entities into their unicode string representations.
 */
function decodeHtmlEntities(str: string): string {
  const entityMap: Record<string, string> = {
    "&nbsp;": " ",
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&apos;": "'",
    "&#39;": "'",
    "&mdash;": " -- ",
    "&ndash;": "-",
    "&hellip;": "...",
    "&bull;": "* ",
    "&lsquo;": "'",
    "&rsquo;": "'",
    "&ldquo;": '"',
    "&rdquo;": '"',
    "&copy;": "(C)",
    "&reg;": "(R)",
    "&trade;": "(TM)",
    "&euro;": "EUR ",
    "&pound;": "GBP ",
    "&yen;": "JPY ",
    "&deg;": " deg",
    "&plusmn;": "+/-",
    "&times;": "x",
    "&divide;": "/",
    "&infin;": "inf",
    "&sect;": "Sec.",
    "&para;": "P.",
  };

  return str
    .replace(/&[a-zA-Z]+;/g, (match) => entityMap[match] ?? match)
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(Number(dec));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return "";
      }
    });
}

/**
 * Maps non-WinAnsi / Unicode symbols and characters to WinAnsi/ASCII equivalents
 * so that pdf-lib's standard Helvetica font NEVER throws encoding errors.
 */
function sanitizeForPdf(text: string): string {
  if (!text) return "";
  let str = decodeHtmlEntities(text);

  // Common Unicode mappings
  const charMap: Record<string, string> = {
    "\u20B9": "Rs. ", // Rupee
    "\u201C": '"', // Left double quote
    "\u201D": '"', // Right double quote
    "\u201E": '"',
    "\u201F": '"',
    "\u00AB": '"',
    "\u00BB": '"',
    "\u2018": "'", // Left single quote
    "\u2019": "'", // Right single quote
    "\u201A": "'",
    "\u201B": "'",
    "\u2032": "'",
    "\u2033": '"',
    "\u2014": " -- ", // Em dash
    "\u2013": "-", // En dash
    "\u2015": "-",
    "\u2012": "-",
    "\u2212": "-",
    "\u2022": "* ", // Bullet
    "\u25E6": "* ",
    "\u25AA": "* ",
    "\u25AB": "* ",
    "\u25CF": "* ",
    "\u25CB": "* ",
    "\u25C6": "* ",
    "\u25C7": "* ",
    "\u27A2": "-> ",
    "\u2794": "-> ",
    "\u279C": "-> ",
    "\u2192": "-> ",
    "\u2190": "<- ",
    "\u2194": "<-> ",
    "\u21D2": "=> ",
    "\u21D0": "<= ",
    "\u21D4": "<=> ",
    "\u2026": "...",
    "\u00A0": " ",
    "\u2000": " ",
    "\u2001": " ",
    "\u2002": " ",
    "\u2003": " ",
    "\u2004": " ",
    "\u2005": " ",
    "\u2006": " ",
    "\u2007": " ",
    "\u2008": " ",
    "\u2009": " ",
    "\u200A": " ",
    "\u202F": " ",
    "\u205F": " ",
    "\u3000": " ",
    "\u200B": "", // Zero-width space
    "\uFEFF": "",
    "\u200C": "",
    "\u200D": "",
    "\u2713": "[x]", // Checkmark
    "\u2714": "[x]",
    "\u2717": "[ ]", // Cross mark
    "\u2715": "[ ]",
    "\u2264": "<=",
    "\u2265": ">=",
    "\u2260": "!=",
    "\u2248": "~",
    "\u221E": "inf",
    "\u00B1": "+/-",
    "\u00D7": "x",
    "\u00F7": "/",
    "\u2122": "(TM)",
    "\u00A9": "(C)",
    "\u00AE": "(R)",
    "\u00B0": " deg",
    "\u00B5": "u",
    "\t": "    ",
  };

  for (const [key, val] of Object.entries(charMap)) {
    if (str.includes(key)) {
      str = str.replaceAll(key, val);
    }
  }

  // Decompose accented characters to base Latin characters (e.g. é -> e)
  str = str.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

  // Replace any remaining non-encodable characters with safe ASCII characters
  const safeChars: string[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    // Standard printable ASCII (32-126) or newline/tab
    if (code >= 32 && code <= 126) {
      safeChars.push(str[i]);
    } else if (code === 10 || code === 13) {
      safeChars.push("\n");
    } else if (code >= 160 && code <= 255) {
      // Latin-1 supplement
      safeChars.push(str[i]);
    } else {
      // Replace non-Latin/complex Unicode or emojis with a space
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
 * Catches headings, paragraphs, lists, tables, images, dividers, code blocks, and blockquotes
 * so that no content or code snippets are dropped.
 */
function parseMammothHtml(html: string): DocxBlock[] {
  const blocks: DocxBlock[] = [];

  // Match tags of interest: headings, paragraphs, lists, table rows, images, hr, pre, code, blockquote, div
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

    // Check if innerHtml contains embedded images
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

    // Strip HTML tags for text content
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
      // For table rows, separate cells by tab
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

  // If document was completely empty, add a default paragraph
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

  const pages: PDFPage[] = [];
  let currentPage = pdfDoc.addPage([a4Width, a4Height]);
  pages.push(currentPage);
  let currentY = a4Height - topMargin;

  function ensureSpace(requiredHeight: number): PDFPage {
    if (currentY - requiredHeight < bottomMargin) {
      currentPage = pdfDoc.addPage([a4Width, a4Height]);
      pages.push(currentPage);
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

      // Space before heading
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
      currentY -= 4; // Space after heading
    } else if (block.type === "paragraph") {
      const fontSize = 10.5;
      const lineHeight = 15;
      const paragraphText = sanitizeForPdf(block.text || "");
      const wrapped = wrapText(paragraphText, font, fontSize, contentWidth);

      for (const line of wrapped) {
        if (!line.trim()) {
          currentY -= 6; // Paragraph gap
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
      currentY -= 4; // Space after paragraph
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
        // Normalize image to PNG via sharp
        const pngBuffer = await sharp(imgBuffer, { limitInputPixels: 268402689 })
          .rotate()
          .flatten({ background: "white" })
          .png()
          .toBuffer();

        const embeddedImage = await pdfDoc.embedPng(pngBuffer);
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
        currentY -= renderHeight + 12;
      } catch {
        // Skip unrenderable embedded image
      }
    }
  }

  return Buffer.from(await pdfDoc.save());
}

/**
 * Renders plain text into a paginated A4 PDF using pdf-lib.
 * Used for .txt, .csv, .md and fallback text rendering.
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
  const margin = 45;
  const contentWidth = a4Width - margin * 2;
  const fontSize = isMono ? 9.5 : 10.5;
  const lineHeight = isMono ? 13 : 15;
  const topMargin = 50;
  const bottomMargin = 40;
  const linesPerPage = Math.floor((a4Height - topMargin - bottomMargin) / lineHeight);

  // Expand tabs to 4 spaces to preserve column alignment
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
      color: rgb(0.4, 0.4, 0.45),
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
      color: rgb(0.88, 0.88, 0.9),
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
