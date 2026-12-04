import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";

interface Canvas2DLike {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textBaseline: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  drawImage(img: unknown, x: number, y: number, w: number, h: number): void;
}

interface CanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): Canvas2DLike;
  toBuffer(mime: "image/png"): Buffer;
}

interface NapiCanvasModule {
  createCanvas: (width: number, height: number) => CanvasLike;
  loadImage: (input: Buffer) => Promise<{ width: number; height: number }>;
  GlobalFonts?: {
    registerFromPath: (fontPath: string, nameAlias?: string) => boolean;
  };
}

let cachedCanvasMod: NapiCanvasModule | null | undefined;
let fontsRegistered = false;

function getCanvasModule(): NapiCanvasModule | null {
  if (cachedCanvasMod !== undefined) {
    return cachedCanvasMod;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedCanvasMod = require("@napi-rs/canvas") as NapiCanvasModule;
  } catch {
    cachedCanvasMod = null;
  }
  return cachedCanvasMod;
}

const WINANSI_SAFE_PUNCTUATION =
  /[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u2022\u20B9\u00A0\u20AC\u2122\u00AE\u00A9\u00B0\u00D7\u00F7]/g;

/**
 * Returns true if the input contains characters outside ISO-8859-1 / standard WinAnsi
 * (such as Hindi Devanagari, regional Indian scripts, Arabic, CJK, Cyrillic, etc.)
 * that pdf-lib StandardFonts cannot encode.
 */
export function needsUnicodePdfRenderer(text: string): boolean {
  if (!text) return false;
  const cleaned = text.replace(WINANSI_SAFE_PUNCTUATION, " ");
  return /[^\u0000-\u00FF]/.test(cleaned);
}

function registerSystemFonts(canvasMod: NapiCanvasModule): string {
  if (!fontsRegistered && canvasMod.GlobalFonts?.registerFromPath) {
    fontsRegistered = true;
    const candidates: Array<{ file: string; alias: string }> = [
      // Windows comprehensive Indic + Latin UI font
      { file: "C:\\Windows\\Fonts\\Nirmala.ttc", alias: "PrintivaIndic" },
      { file: "C:\\Windows\\Fonts\\NirmalaB.ttf", alias: "PrintivaIndicBold" },
      { file: "C:\\Windows\\Fonts\\mangal.ttf", alias: "PrintivaIndic" },
      { file: "C:\\Windows\\Fonts\\segoeui.ttf", alias: "PrintivaSans" },
      { file: "C:\\Windows\\Fonts\\arial.ttf", alias: "PrintivaSans" },
      { file: "C:\\Windows\\Fonts\\consola.ttf", alias: "PrintivaMono" },
      // Linux / Serverless Indic & Unicode fonts
      { file: "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf", alias: "PrintivaIndic" },
      { file: "/usr/share/fonts/opentype/noto/NotoSansDevanagari-Regular.ttf", alias: "PrintivaIndic" },
      { file: "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", alias: "PrintivaSans" },
      { file: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", alias: "PrintivaSans" },
      { file: "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", alias: "PrintivaSans" },
      // macOS
      { file: "/System/Library/Fonts/Kohinoor.ttc", alias: "PrintivaIndic" },
      { file: "/Library/Fonts/Arial Unicode.ttf", alias: "PrintivaIndic" },
    ];

    // Also allow bundled project font override if present
    const customFont = path.join(process.cwd(), "assets", "fonts", "NotoSansDevanagari-Regular.ttf");
    if (fs.existsSync(customFont)) {
      candidates.unshift({ file: customFont, alias: "PrintivaIndic" });
    }

    for (const c of candidates) {
      try {
        if (fs.existsSync(c.file)) {
          canvasMod.GlobalFonts.registerFromPath(c.file, c.alias);
        }
      } catch {
        // Ignore unreadable font file
      }
    }
  }

  return "PrintivaIndic, Nirmala UI, Noto Sans Devanagari, Kohinoor Devanagari, Arial Unicode MS, PrintivaSans, DejaVu Sans, Segoe UI, Arial, sans-serif";
}

function splitGraphemes(text: string): string[] {
  try {
    const Segmenter = (
      Intl as unknown as {
        Segmenter?: new (
          locale: string,
          options: { granularity: string },
        ) => { segment: (input: string) => Iterable<{ segment: string }> };
      }
    ).Segmenter;
    if (typeof Segmenter === "function") {
      const segmenter = new Segmenter("en", { granularity: "grapheme" });
      return Array.from(segmenter.segment(text), (s) => s.segment);
    }
  } catch {
    // Fallback
  }
  return Array.from(text);
}

function wrapUnicodeLine(ctx: Canvas2DLike, line: string, maxWidth: number): string[] {
  const clean = line.replace(/\r/g, "");
  if (!clean.trim()) return [""];

  const words = clean.split(/(\s+)/);
  const out: string[] = [];
  let current = "";

  for (const token of words) {
    if (!token) continue;
    const candidate = current + token;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current.trim().length > 0) {
      out.push(current.trimEnd());
      current = token.trimStart();
      if (!current) continue;
    } else {
      current = token;
    }

    // Break oversized unspaced token by grapheme cluster (preserving Indic matras)
    if (ctx.measureText(current).width > maxWidth) {
      const graphemes = splitGraphemes(current);
      let chunk = "";
      for (const g of graphemes) {
        const nextChunk = chunk + g;
        if (ctx.measureText(nextChunk).width <= maxWidth) {
          chunk = nextChunk;
        } else {
          if (chunk) out.push(chunk);
          chunk = g;
        }
      }
      current = chunk;
    }
  }

  if (current.length > 0) {
    out.push(current.trimEnd());
  }
  return out.length > 0 ? out : [""];
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    "&nbsp;": " ",
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&apos;": "'",
    "&#39;": "'",
    "&mdash;": "—",
    "&ndash;": "–",
    "&hellip;": "...",
    "&lsquo;": "‘",
    "&rsquo;": "’",
    "&ldquo;": "“",
    "&rdquo;": "”",
    "&bull;": "•",
    "&copy;": "©",
    "&reg;": "®",
    "&trade;": "™",
    "&deg;": "°",
    "&times;": "×",
    "&divide;": "÷",
    "&rupee;": "₹",
  };
  return input
    .replace(/&[a-zA-Z0-9]+;/g, (m) => named[m] ?? m)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

type HtmlBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "code"; text: string }
  | { kind: "hr" }
  | { kind: "tableRow"; cells: string[] }
  | { kind: "image"; mime: string; data: Buffer }
  | { kind: "paragraph"; text: string };

function stripTagsToText(htmlFragment: string): string {
  return decodeHtmlEntities(
    htmlFragment
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseDocxHtml(html: string): HtmlBlock[] {
  const blocks: HtmlBlock[] = [];
  const tokenRegex =
    /(<h([1-6])[^>]*>[\s\S]*?<\/h\2>|<li[^>]*>[\s\S]*?<\/li>|<blockquote[^>]*>[\s\S]*?<\/blockquote>|<pre[^>]*>[\s\S]*?<\/pre>|<tr[^>]*>[\s\S]*?<\/tr>|<hr[^>]*\/?>|<img[^>]+src="data:(image\/[^;]+);base64,([^"]+)"[^>]*\/?>|<p[^>]*>[\s\S]*?<\/p>)/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(html)) !== null) {
    if (match.index > lastIndex) {
      const loose = stripTagsToText(html.slice(lastIndex, match.index));
      if (loose) blocks.push({ kind: "paragraph", text: loose });
    }
    lastIndex = match.index + match[0].length;
    const raw = match[0];

    if (/^<hr/i.test(raw)) {
      blocks.push({ kind: "hr" });
      continue;
    }
    if (match[1] && match[3] && match[4] && /^<img/i.test(raw)) {
      try {
        blocks.push({
          kind: "image",
          mime: match[3],
          data: Buffer.from(match[4], "base64"),
        });
      } catch {
        // Ignore broken base64 image
      }
      continue;
    }
    const hMatch = /^<h([1-6])/i.exec(raw);
    if (hMatch) {
      const txt = stripTagsToText(raw);
      if (txt) blocks.push({ kind: "heading", level: Number(hMatch[1]), text: txt });
      continue;
    }
    if (/^<li/i.test(raw)) {
      const txt = stripTagsToText(raw);
      if (txt) blocks.push({ kind: "list", text: txt });
      continue;
    }
    if (/^<blockquote/i.test(raw)) {
      const txt = stripTagsToText(raw);
      if (txt) blocks.push({ kind: "quote", text: txt });
      continue;
    }
    if (/^<pre/i.test(raw)) {
      const txt = decodeHtmlEntities(raw.replace(/<[^>]+>/g, "")).trim();
      if (txt) blocks.push({ kind: "code", text: txt });
      continue;
    }
    if (/^<tr/i.test(raw)) {
      const cells: string[] = [];
      const cellRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRe.exec(raw)) !== null) {
        cells.push(stripTagsToText(cellMatch[1]));
      }
      if (cells.length > 0) blocks.push({ kind: "tableRow", cells });
      continue;
    }
    const txt = stripTagsToText(raw);
    if (txt) blocks.push({ kind: "paragraph", text: txt });
  }

  if (lastIndex < html.length) {
    const tail = stripTagsToText(html.slice(lastIndex));
    if (tail) blocks.push({ kind: "paragraph", text: tail });
  }
  return blocks;
}

const A4_PT_WIDTH = 595.28;
const A4_PT_HEIGHT = 841.89;
// 2x scale = 144 DPI crisp typography + graphics on thermal/laser printers without inflating file sizes
const SCALE = 2;
const PX_WIDTH = Math.round(A4_PT_WIDTH * SCALE);
const PX_HEIGHT = Math.round(A4_PT_HEIGHT * SCALE);
const MARGIN = 44 * SCALE;
const TOP_MARGIN = 48 * SCALE;
const BOTTOM_MARGIN = 46 * SCALE;
const CONTENT_WIDTH = PX_WIDTH - MARGIN * 2;

function createPageCanvas(canvasMod: NapiCanvasModule): { canvas: CanvasLike; ctx: Canvas2DLike } {
  const canvas = canvasMod.createCanvas(PX_WIDTH, PX_HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PX_WIDTH, PX_HEIGHT);
  ctx.textBaseline = "top";
  return { canvas, ctx };
}

async function assembleCanvasesToPdf(
  canvases: CanvasLike[],
  fontStack: string,
): Promise<Buffer> {
  const totalPages = canvases.length;
  if (totalPages > 1) {
    for (let i = 0; i < totalPages; i++) {
      const ctx = canvases[i].getContext("2d");
      ctx.font = `${9 * SCALE}px ${fontStack}`;
      ctx.fillStyle = "#64748b";
      ctx.textBaseline = "bottom";
      const label = `Page ${i + 1} of ${totalPages}`;
      const lw = ctx.measureText(label).width;
      ctx.fillText(label, PX_WIDTH - MARGIN - lw, PX_HEIGHT - 18 * SCALE);
    }
  }

  const pdfDoc = await PDFDocument.create();
  for (const c of canvases) {
    const pngBuf = c.toBuffer("image/png");
    const img = await pdfDoc.embedPng(pngBuf);
    const page = pdfDoc.addPage([A4_PT_WIDTH, A4_PT_HEIGHT]);
    page.drawImage(img, {
      x: 0,
      y: 0,
      width: A4_PT_WIDTH,
      height: A4_PT_HEIGHT,
    });
  }
  return Buffer.from(await pdfDoc.save());
}

/**
 * Renders plain text/code containing non-Latin scripts (Hindi Devanagari, Tamil, etc.)
 * into a multi-page A4 PDF using `@napi-rs/canvas` and installed system Indic/Unicode fonts.
 */
export async function renderUnicodeTextToPdf(
  textContent: string,
  filename?: string,
): Promise<Buffer | null> {
  void filename;
  const canvasMod = getCanvasModule();
  if (!canvasMod) return null;

  try {
    const fontStack = registerSystemFonts(canvasMod);
    const monoStack = `PrintivaMono, Consolas, "DejaVu Sans Mono", ${fontStack}`;
    const fontSize = 10.5 * SCALE;
    const lineHeight = 16 * SCALE;

    const canvases: CanvasLike[] = [];
    let current = createPageCanvas(canvasMod);
    canvases.push(current.canvas);
    let y = TOP_MARGIN;

    const rawLines = textContent.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const useMono = /^\s*[{[]/.test(textContent.trim());
    const fontSpec = `${fontSize}px ${useMono ? monoStack : fontStack}`;

    current.ctx.font = fontSpec;
    for (const rawLine of rawLines) {
      const expanded = rawLine.replace(/\t/g, "  ");
      const wrapped = wrapUnicodeLine(current.ctx, expanded, CONTENT_WIDTH);
      for (const line of wrapped) {
        if (y + lineHeight > PX_HEIGHT - BOTTOM_MARGIN) {
          current = createPageCanvas(canvasMod);
          canvases.push(current.canvas);
          current.ctx.font = fontSpec;
          y = TOP_MARGIN;
        }
        current.ctx.fillStyle = "#0f172a";
        current.ctx.fillText(line, MARGIN, y);
        y += lineHeight;
      }
    }

    return await assembleCanvasesToPdf(canvases, fontStack);
  } catch {
    return null;
  }
}

/**
 * Renders DOCX HTML containing non-Latin scripts (Hindi Devanagari, regional languages, etc.)
 * into a multi-page A4 PDF using `@napi-rs/canvas` + system Indic/Unicode fonts.
 */
export async function renderUnicodeDocxHtmlToPdf(
  html: string,
  filename?: string,
): Promise<Buffer | null> {
  void filename;
  const canvasMod = getCanvasModule();
  if (!canvasMod) return null;

  try {
    const fontStack = registerSystemFonts(canvasMod);
    const monoStack = `PrintivaMono, Consolas, "DejaVu Sans Mono", ${fontStack}`;
    const blocks = parseDocxHtml(html);

    const canvases: CanvasLike[] = [];
    let current = createPageCanvas(canvasMod);
    canvases.push(current.canvas);
    let y = TOP_MARGIN;

    const ensureSpace = (needed: number) => {
      if (y + needed > PX_HEIGHT - BOTTOM_MARGIN) {
        current = createPageCanvas(canvasMod);
        canvases.push(current.canvas);
        y = TOP_MARGIN;
      }
    };

    for (const block of blocks) {
      if (block.kind === "hr") {
        ensureSpace(20 * SCALE);
        y += 6 * SCALE;
        current.ctx.strokeStyle = "#cbd5e1";
        current.ctx.lineWidth = 1 * SCALE;
        current.ctx.beginPath();
        current.ctx.moveTo(MARGIN, y);
        current.ctx.lineTo(PX_WIDTH - MARGIN, y);
        current.ctx.stroke();
        y += 12 * SCALE;
        continue;
      }

      if (block.kind === "image") {
        try {
          const loaded = await canvasMod.loadImage(block.data);
          if (loaded.width > 0 && loaded.height > 0) {
            const maxImgW = CONTENT_WIDTH;
            const maxImgH = (PX_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN) * 0.7;
            const ratio = Math.min(maxImgW / loaded.width, maxImgH / loaded.height, 1);
            const drawW = loaded.width * ratio;
            const drawH = loaded.height * ratio;
            ensureSpace(drawH + 12 * SCALE);
            current.ctx.drawImage(loaded, MARGIN, y, drawW, drawH);
            y += drawH + 10 * SCALE;
          }
        } catch {
          // Ignore invalid embedded image
        }
        continue;
      }

      if (block.kind === "tableRow") {
        const colCount = Math.max(block.cells.length, 1);
        const colW = CONTENT_WIDTH / colCount;
        const cellPad = 6 * SCALE;
        const fontSize = 9.5 * SCALE;
        const lineHeight = 14 * SCALE;
        current.ctx.font = `${fontSize}px ${fontStack}`;
        const wrappedCols = block.cells.map((cell) => wrapUnicodeLine(current.ctx, cell, Math.max(colW - cellPad * 2, 40)));
        const maxLines = Math.max(...wrappedCols.map((c) => c.length), 1);
        const rowH = maxLines * lineHeight + cellPad * 2;
        ensureSpace(rowH);

        current.ctx.strokeStyle = "#cbd5e1";
        current.ctx.lineWidth = 0.8 * SCALE;
        for (let ci = 0; ci < colCount; ci++) {
          const cx = MARGIN + ci * colW;
          current.ctx.strokeRect(cx, y, colW, rowH);
          current.ctx.fillStyle = "#0f172a";
          let cy = y + cellPad;
          for (const ln of wrappedCols[ci] || []) {
            current.ctx.fillText(ln, cx + cellPad, cy);
            cy += lineHeight;
          }
        }
        y += rowH;
        continue;
      }

      if (block.kind === "heading") {
        const sizeMap: Record<number, number> = { 1: 18, 2: 15, 3: 13, 4: 11.5, 5: 11, 6: 10.5 };
        const fontSize = (sizeMap[block.level] ?? 12) * SCALE;
        const lineHeight = fontSize * 1.45;
        current.ctx.font = `bold ${fontSize}px ${fontStack}`;
        const lines = wrapUnicodeLine(current.ctx, block.text, CONTENT_WIDTH);
        ensureSpace(lineHeight * Math.min(lines.length, 2) + 8 * SCALE);
        y += 6 * SCALE;
        for (const line of lines) {
          ensureSpace(lineHeight);
          current.ctx.font = `bold ${fontSize}px ${fontStack}`;
          current.ctx.fillStyle = "#0f172a";
          current.ctx.fillText(line, MARGIN, y);
          y += lineHeight;
        }
        y += 5 * SCALE;
        continue;
      }

      if (block.kind === "list") {
        const fontSize = 11 * SCALE;
        const lineHeight = 16.5 * SCALE;
        const indent = 16 * SCALE;
        current.ctx.font = `${fontSize}px ${fontStack}`;
        const lines = wrapUnicodeLine(current.ctx, block.text, CONTENT_WIDTH - indent);
        for (let idx = 0; idx < lines.length; idx++) {
          ensureSpace(lineHeight);
          current.ctx.font = `${fontSize}px ${fontStack}`;
          current.ctx.fillStyle = "#0f172a";
          if (idx === 0) {
            current.ctx.fillText("•", MARGIN + 4 * SCALE, y);
          }
          current.ctx.fillText(lines[idx], MARGIN + indent, y);
          y += lineHeight;
        }
        y += 3 * SCALE;
        continue;
      }

      if (block.kind === "quote") {
        const fontSize = 10.5 * SCALE;
        const lineHeight = 16 * SCALE;
        const indent = 14 * SCALE;
        current.ctx.font = `italic ${fontSize}px ${fontStack}`;
        const lines = wrapUnicodeLine(current.ctx, block.text, CONTENT_WIDTH - indent);
        for (const line of lines) {
          ensureSpace(lineHeight);
          current.ctx.strokeStyle = "#94a3b8";
          current.ctx.lineWidth = 2.5 * SCALE;
          current.ctx.beginPath();
          current.ctx.moveTo(MARGIN + 3 * SCALE, y);
          current.ctx.lineTo(MARGIN + 3 * SCALE, y + lineHeight);
          current.ctx.stroke();
          current.ctx.font = `italic ${fontSize}px ${fontStack}`;
          current.ctx.fillStyle = "#334155";
          current.ctx.fillText(line, MARGIN + indent, y);
          y += lineHeight;
        }
        y += 4 * SCALE;
        continue;
      }

      if (block.kind === "code") {
        const fontSize = 9.5 * SCALE;
        const lineHeight = 14.5 * SCALE;
        const indent = 10 * SCALE;
        current.ctx.font = `${fontSize}px ${monoStack}`;
        const rawLines = block.text.split("\n");
        for (const raw of rawLines) {
          const lines = wrapUnicodeLine(current.ctx, raw, CONTENT_WIDTH - indent * 2);
          for (const line of lines) {
            ensureSpace(lineHeight);
            current.ctx.fillStyle = "#f1f5f9";
            current.ctx.fillRect(MARGIN, y - 2 * SCALE, CONTENT_WIDTH, lineHeight);
            current.ctx.font = `${fontSize}px ${monoStack}`;
            current.ctx.fillStyle = "#0f172a";
            current.ctx.fillText(line, MARGIN + indent, y);
            y += lineHeight;
          }
        }
        y += 6 * SCALE;
        continue;
      }

      // Default paragraph
      const fontSize = 11 * SCALE;
      const lineHeight = 16.5 * SCALE;
      current.ctx.font = `${fontSize}px ${fontStack}`;
      for (const sub of block.text.split("\n")) {
        const lines = wrapUnicodeLine(current.ctx, sub, CONTENT_WIDTH);
        for (const line of lines) {
          ensureSpace(lineHeight);
          current.ctx.font = `${fontSize}px ${fontStack}`;
          current.ctx.fillStyle = "#0f172a";
          current.ctx.fillText(line, MARGIN, y);
          y += lineHeight;
        }
      }
      y += 5 * SCALE;
    }

    return await assembleCanvasesToPdf(canvases, fontStack);
  } catch {
    return null;
  }
}
