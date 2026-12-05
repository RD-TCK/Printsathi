import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import type { ClaimedJob } from "./types";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), discover: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: mocks.execute }));
vi.mock("./printer-discovery", () => ({
  discoverWindowsPrinters: mocks.discover,
  isPhysicalPrinter: (printer: { name: string }) => printer.name !== "Microsoft Print to PDF",
}));
vi.mock("./logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));
import {
  cleanSpoolDirectory,
  getPreslicedSpoolPath,
  prepareAndPrintBatch,
  prepareAndPrintDocument,
  presliceJobDocument,
  proactiveWarmupPrinter,
  submitToPrinterSerialized,
  wakeWindowsPrinterOptimistic,
} from "./print-executor";

describe("PDF print submission", () => {
  let directory: string;
  let source: string;
  const printerName = "Shop's HP & LaserJet";
  const job = {
    id: "job-test",
    totalPages: 1,
    pagesConfig: [{ startPage: 2, endPage: 2, colorMode: "black_and_white", paperSize: "a4" }],
  } as ClaimedJob;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(os, "platform").mockReturnValue("win32");
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "printsaathi-test-"));
    source = path.join(directory, "customer's file.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.addPage();
    fs.writeFileSync(source, await pdf.save());
    mocks.discover.mockResolvedValue([{ name: printerName, status: "online" }]);
    mocks.execute.mockImplementation((_file, _args, _options, callback) => callback(null, "", ""));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it("reports renderer errors as failures instead of success", async () => {
    mocks.execute.mockImplementation((_file, _args, _options, callback) => callback(new Error("Printer failed")));
    const result = await prepareAndPrintDocument(source, job, printerName);
    expect(result).toMatchObject({
      success: false,
      status: "PRINT_FAILED",
      pagesSubmitted: 0,
      errorMessage: "Printer failed",
    });
  });

  it("keeps selected pages until rendering finishes and reports only submission", async () => {
    let finish!: () => void;
    let sliced!: string;
    mocks.execute.mockImplementation((_file, args, options, callback) => {
      expect(args.slice(0, 2)).toEqual(["-print-to", printerName]);
      expect(args.some((arg: string) => arg.toLowerCase().includes("paper=a4"))).toBe(true);
      expect(options).toMatchObject({ windowsHide: true, timeout: 120000 });
      sliced = args.at(-1);
      finish = () => callback(null, "", "");
    });
    const pending = prepareAndPrintDocument(source, job, printerName);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    // 1 customer page + 1 blank separator sheet = 2 pages in spooled output
    expect((await PDFDocument.load(fs.readFileSync(sliced))).getPageCount()).toBe(2);
    finish();
    expect(await pending).toMatchObject({ success: true, status: "PRINT_SUBMITTED", pagesSubmitted: 1 });
    expect(fs.existsSync(sliced)).toBe(false);
    expect(fs.existsSync(source)).toBe(true);
  });

  it("prints exact number of copies requested by customer with 1 separator sheet at the end of single-sided jobs", async () => {
    let spooledCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      spooledCount = loaded.getPageCount();
      callback(null, "", "");
    });

    // 2 copies of page 1-2 = 4 pages + 1 blank separator page = 5 pages spooled
    const multiCopyJob = {
      id: "job-multi-copy",
      totalPages: 4,
      pagesConfig: [
        {
          startPage: 1,
          endPage: 2,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "single_sided",
          copies: 2,
        },
      ],
    } as ClaimedJob;

    const result = await prepareAndPrintDocument(source, multiCopyJob, printerName);
    expect(result.success).toBe(true);
    expect(result.pagesSubmitted).toBe(4);
    expect(spooledCount).toBe(5);
    expect(mocks.execute).toHaveBeenCalled();
  });

  it("omits separator page when isLastJobForOrder is false in multi-file orders", async () => {
    let spooledCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      spooledCount = loaded.getPageCount();
      callback(null, "", "");
    });

    // 1 customer page + 0 separator page = 1 page spooled (for intermediate files)
    const intermediateJob = {
      id: "job-file-1-of-6",
      totalPages: 1,
      isLastJobForOrder: false,
      pagesConfig: [
        {
          startPage: 1,
          endPage: 1,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "single_sided",
          copies: 1,
        },
      ],
    } as ClaimedJob;

    const result = await prepareAndPrintDocument(source, intermediateJob, printerName);
    expect(result.success).toBe(true);
    expect(result.pagesSubmitted).toBe(1);
    expect(spooledCount).toBe(1); // Exact document page, NO extra separator page!
  });

  it("adds separator page only for the final job in the order (isLastJobForOrder: true)", async () => {
    let spooledCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      spooledCount = loaded.getPageCount();
      callback(null, "", "");
    });

    const finalJob = {
      id: "job-file-6-of-6",
      totalPages: 1,
      isLastJobForOrder: true,
      pagesConfig: [
        {
          startPage: 1,
          endPage: 1,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "single_sided",
          copies: 1,
        },
      ],
    } as ClaimedJob;

    const result = await prepareAndPrintDocument(source, finalJob, printerName);
    expect(result.success).toBe(true);
    expect(result.pagesSubmitted).toBe(1);
    expect(spooledCount).toBe(2); // 1 customer page + 1 separator page
  });

  it("respects includeSeparatorPage override in options", async () => {
    let spooledCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      spooledCount = loaded.getPageCount();
      callback(null, "", "");
    });

    const jobWithoutSetting = {
      id: "job-override-test",
      totalPages: 1,
      pagesConfig: [
        {
          startPage: 1,
          endPage: 1,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "single_sided",
          copies: 1,
        },
      ],
    } as ClaimedJob;

    const result = await prepareAndPrintDocument(source, jobWithoutSetting, printerName, undefined, {
      includeSeparatorPage: false,
    });
    expect(result.success).toBe(true);
    expect(spooledCount).toBe(1);
  });

  it("spools to Windows print queue even when physical printer is offline", async () => {
    mocks.discover.mockResolvedValue([{ name: printerName, status: "offline" }]);
    const res = await prepareAndPrintDocument(source, job, printerName);
    expect(res.success).toBe(true);
    expect(res.status).toBe("PRINT_SUBMITTED");
    expect(mocks.execute).toHaveBeenCalled();
  });

  it("rejects virtual printers and invalid ranges", async () => {
    mocks.discover.mockResolvedValue([{ name: "Microsoft Print to PDF", status: "online" }]);
    expect((await prepareAndPrintDocument(source, job, "Microsoft Print to PDF")).success).toBe(false);
    mocks.discover.mockResolvedValue([{ name: printerName, status: "online" }]);
    const invalidJob = { ...job, pagesConfig: [{ ...job.pagesConfig[0], endPage: 99 }] };
    expect((await prepareAndPrintDocument(source, invalidJob, printerName)).success).toBe(false);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("slices only odd pages when duplexStep is 'odd' and only even pages when duplexStep is 'even'", async () => {
    // Create a 4-page source PDF (Pages 1, 2, 3, 4)
    const multiPageSource = path.join(directory, "four_pages.pdf");
    const fourPagePdf = await PDFDocument.create();
    fourPagePdf.addPage();
    fourPagePdf.addPage();
    fourPagePdf.addPage();
    fourPagePdf.addPage();
    fs.writeFileSync(multiPageSource, await fourPagePdf.save());

    const duplexJobOdd = {
      id: "job-duplex-odd",
      totalPages: 4,
      duplexStep: "odd",
      pagesConfig: [
        { startPage: 1, endPage: 4, colorMode: "black_and_white", paperSize: "a4", sideMode: "double_sided" },
      ],
    } as ClaimedJob;

    let oddPagesCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const doc = await PDFDocument.load(fs.readFileSync(p));
      oddPagesCount = doc.getPageCount();
      callback(null, "", "");
    });

    const oddResult = await prepareAndPrintDocument(multiPageSource, duplexJobOdd, printerName);
    expect(oddResult.success).toBe(true);
    // 2 odd pages (1, 3) - no separator blank page in manual duplex
    expect(oddPagesCount).toBe(2);
    expect(oddResult.pagesSubmitted).toBe(2);

    const duplexJobEven = {
      id: "job-duplex-even",
      totalPages: 4,
      duplexStep: "even",
      pagesConfig: [{ startPage: 1, endPage: 4, colorMode: "black_and_white", paperSize: "a4" }],
    } as ClaimedJob;

    let evenPagesCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const doc = await PDFDocument.load(fs.readFileSync(p));
      evenPagesCount = doc.getPageCount();
      callback(null, "", "");
    });

    const evenResult = await prepareAndPrintDocument(multiPageSource, duplexJobEven, printerName);
    expect(evenResult.success).toBe(true);
    // 2 even pages (2, 4) + 1 blank separator page at end of completed job = 3 pages
    expect(evenPagesCount).toBe(3);
    expect(evenResult.pagesSubmitted).toBe(2);

    // Single page document in even step should complete with 0 pages submitted and not invoke renderer
    const singlePageSource = path.join(directory, "single_page.pdf");
    const singlePagePdf = await PDFDocument.create();
    singlePagePdf.addPage();
    fs.writeFileSync(singlePageSource, await singlePagePdf.save());

    mocks.execute.mockClear();
    const singlePageJobEven = {
      id: "job-single-even",
      totalPages: 1,
      duplexStep: "even",
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    } as ClaimedJob;

    const singlePageResult = await prepareAndPrintDocument(singlePageSource, singlePageJobEven, printerName);
    expect(singlePageResult.success).toBe(true);
    expect(singlePageResult.pagesSubmitted).toBe(0);
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("collates multiple copies per copy for manual duplex passes", async () => {
    // 4-page source PDF
    const fourPageSource = path.join(directory, "multi_copy_4p.pdf");
    const doc = await PDFDocument.create();
    for (let i = 0; i < 4; i++) doc.addPage();
    fs.writeFileSync(fourPageSource, await doc.save());

    // 2 copies of 4-page document in odd step
    const jobOddCopies = {
      id: "job-odd-copies",
      totalPages: 4,
      duplexStep: "odd",
      pagesConfig: [
        {
          startPage: 1,
          endPage: 4,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "double_sided",
          copies: 2,
        },
      ],
    } as ClaimedJob;

    let oddPdfPages = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      oddPdfPages = loaded.getPageCount();
      callback(null, "", "");
    });

    const oddRes = await prepareAndPrintDocument(fourPageSource, jobOddCopies, printerName);
    expect(oddRes.success).toBe(true);
    // 2 odd pages * 2 copies = 4 pages (collated Copy 1: [1, 3], Copy 2: [1, 3])
    expect(oddPdfPages).toBe(4);
    expect(oddRes.pagesSubmitted).toBe(4);

    // 2 copies of 4-page document in even step
    const jobEvenCopies = {
      id: "job-even-copies",
      totalPages: 4,
      duplexStep: "even",
      pagesConfig: [
        {
          startPage: 1,
          endPage: 4,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "double_sided",
          copies: 2,
        },
      ],
    } as ClaimedJob;

    let evenPdfPages = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      evenPdfPages = loaded.getPageCount();
      callback(null, "", "");
    });

    const evenRes = await prepareAndPrintDocument(fourPageSource, jobEvenCopies, printerName);
    expect(evenRes.success).toBe(true);
    // 2 even pages * 2 copies = 4 pages + 1 blank separator page = 5 pages
    expect(evenPdfPages).toBe(5);
    expect(evenRes.pagesSubmitted).toBe(4);
  });

  it("uses hardware duplex with duplex setting and pads odd-length copies when printer supports duplex", async () => {
    // Hardware duplex printer
    const duplexPrinterName = "Canon iR-ADV 6075";
    mocks.discover.mockResolvedValue([
      {
        name: duplexPrinterName,
        status: "online",
        capabilities: { duplexSupport: true, colorSupport: false, paperSizes: ["A4"] },
      },
    ]);

    // 3-page document with 2 copies
    const threePageSource = path.join(directory, "three_pages.pdf");
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i++) doc.addPage();
    fs.writeFileSync(threePageSource, await doc.save());

    const hardwareDuplexJob = {
      id: "job-hw-duplex",
      totalPages: 3,
      pagesConfig: [
        {
          startPage: 1,
          endPage: 3,
          colorMode: "black_and_white",
          paperSize: "a4",
          sideMode: "double_sided",
          copies: 2,
        },
      ],
    } as ClaimedJob;

    let submittedSettings = "";
    let spooledPageCount = 0;
    mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
      const settingsIndex = args.indexOf("-print-settings");
      if (settingsIndex !== -1) {
        submittedSettings = args[settingsIndex + 1];
      }
      const p = args.at(-1);
      const loaded = await PDFDocument.load(fs.readFileSync(p));
      spooledPageCount = loaded.getPageCount();
      callback(null, "", "");
    });

    const result = await prepareAndPrintDocument(threePageSource, hardwareDuplexJob, duplexPrinterName);
    expect(result.success).toBe(true);
    expect(result.duplexModeUsed).toBe("hardware");
    // SumatraPDF setting must include "duplex"
    expect(submittedSettings).toContain("duplex");
    // 3 pages + 1 blank padding per copy * 2 copies = 8 spooled pages + 2 blank separator pages (1 physical double-sided sheet) = 10
    expect(spooledPageCount).toBe(10);
    expect(result.pagesSubmitted).toBe(6);
  });

  describe("Hardware Isolation Enforcement Guards", () => {
    it("strictly blocks Black & White job from spooling to a Color printer", async () => {
      const colorPrinterName = "Epson EcoTank Color";
      mocks.discover.mockResolvedValue([
        {
          name: colorPrinterName,
          status: "online",
          capabilities: { colorSupport: true, duplexSupport: false, paperSizes: ["A4"] },
        },
      ]);

      const bwJob = {
        id: "job-bw-violator",
        totalPages: 1,
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
      } as ClaimedJob;

      const result = await prepareAndPrintDocument(source, bwJob, colorPrinterName);
      expect(result.success).toBe(false);
      expect(result.status).toBe("PRINT_FAILED");
      expect(result.errorMessage).toContain("Hardware Isolation Violation");
      expect(result.errorMessage).toContain("Black & White job");
      expect(mocks.execute).not.toHaveBeenCalled();
    });

    it("allows Black & White job on Color printer when allowColorFallback is enabled", async () => {
      const colorPrinterName = "Epson EcoTank Color";
      mocks.discover.mockResolvedValue([
        {
          name: colorPrinterName,
          status: "online",
          capabilities: { colorSupport: true, duplexSupport: false, paperSizes: ["A4"] },
        },
      ]);

      const bwJobWithFallback = {
        id: "job-bw-fallback",
        totalPages: 1,
        allowColorFallback: true,
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
      } as ClaimedJob;

      const result = await prepareAndPrintDocument(source, bwJobWithFallback, colorPrinterName);
      expect(result.success).toBe(true);
      expect(result.status).toBe("PRINT_SUBMITTED");
      expect(mocks.execute).toHaveBeenCalled();
    });

    it("strictly blocks Double-Sided job from spooling to a Simplex printer", async () => {
      const simplexPrinterName = "HP LaserJet 1020 (Simplex)";
      mocks.discover.mockResolvedValue([
        {
          name: simplexPrinterName,
          status: "online",
          capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["A4"] },
        },
      ]);

      const duplexJob = {
        id: "job-duplex-violator",
        totalPages: 2,
        pagesConfig: [
          { startPage: 1, endPage: 2, colorMode: "black_and_white", sideMode: "double_sided", paperSize: "a4" },
        ],
      } as ClaimedJob;

      const result = await prepareAndPrintDocument(source, duplexJob, simplexPrinterName);
      expect(result.success).toBe(false);
      expect(result.status).toBe("PRINT_FAILED");
      expect(result.errorMessage).toContain("Hardware Isolation Violation");
      expect(result.errorMessage).toContain("cannot be sent to Simplex printer");
      expect(mocks.execute).not.toHaveBeenCalled();
    });

    it("strictly blocks Color job from spooling to a Monochrome printer", async () => {
      const monoPrinterName = "HP LaserJet M1005 (Mono)";
      mocks.discover.mockResolvedValue([
        {
          name: monoPrinterName,
          status: "online",
          capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["A4"] },
        },
      ]);

      const colorJob = {
        id: "job-color-violator",
        totalPages: 1,
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" }],
      } as ClaimedJob;

      const result = await prepareAndPrintDocument(source, colorJob, monoPrinterName);
      expect(result.success).toBe(false);
      expect(result.status).toBe("PRINT_FAILED");
      expect(result.errorMessage).toContain("Hardware Isolation Violation");
      expect(result.errorMessage).toContain("cannot be sent to Monochrome printer");
      expect(mocks.execute).not.toHaveBeenCalled();
    });

    it("allows Color job to spool to Monochrome printer in grayscale mode when allowMonoFallback is enabled", async () => {
      const monoPrinterName = "HP LaserJet M1005 (Mono)";
      mocks.discover.mockResolvedValue([
        {
          name: monoPrinterName,
          status: "online",
          capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["A4"] },
        },
      ]);

      const colorJob = {
        id: "job-color-fallback",
        totalPages: 1,
        allowMonoFallback: true,
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" }],
      } as ClaimedJob;

      const result = await prepareAndPrintDocument(source, colorJob, monoPrinterName);
      expect(result.success).toBe(true);
      expect(result.status).toBe("PRINT_SUBMITTED");
      expect(mocks.execute).toHaveBeenCalled();
    });
  });

  describe("continuous batch printing for multi-image orders", () => {
    it("merges 4 separate pictures into 1 continuous print spool job with exactly 1 separator page", async () => {
      let spooledPageCount = 0;
      let spooledPath = "";
      mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
        spooledPath = args.at(-1);
        const loaded = await PDFDocument.load(fs.readFileSync(spooledPath));
        spooledPageCount = loaded.getPageCount();
        callback(null, "", "");
      });

      // Create 4 test source files representing 4 pictures
      const picSources: string[] = [];
      for (let i = 1; i <= 4; i++) {
        const picDoc = await PDFDocument.create();
        picDoc.addPage();
        const picPath = path.join(directory, `pic_${i}.pdf`);
        fs.writeFileSync(picPath, await picDoc.save());
        picSources.push(picPath);
      }

      const batchItems = picSources.map((p, idx) => ({
        sourcePath: p,
        job: {
          id: `pic-job-${idx + 1}`,
          orderId: "order-4-pics",
          totalPages: 1,
          isLastJobForOrder: idx === 3,
          pagesConfig: [
            {
              startPage: 1,
              endPage: 1,
              colorMode: "black_and_white",
              paperSize: "a4",
              sideMode: "single_sided",
            },
          ],
        } as ClaimedJob,
      }));

      const result = await prepareAndPrintBatch(batchItems, printerName, { includeSeparatorPage: true });

      expect(result.success).toBe(true);
      expect(result.pagesSubmitted).toBe(4);
      // 4 photos + 1 separator page = 5 pages in single spool document
      expect(spooledPageCount).toBe(5);
      // SumatraPDF was invoked only once for all 4 photos!
      expect(mocks.execute).toHaveBeenCalledTimes(1);
    });

    it("pre-slices custom page ranges in background and uses the presliced file on print", async () => {
      const multiDoc = await PDFDocument.create();
      multiDoc.addPage();
      multiDoc.addPage();
      multiDoc.addPage();
      multiDoc.addPage();
      multiDoc.addPage();
      const multiSource = path.join(directory, "five_page.pdf");
      fs.writeFileSync(multiSource, await multiDoc.save());

      const sliceJob = {
        id: "job-preslice-test",
        orderId: "order-slice",
        totalPages: 5,
        pagesConfig: [
          {
            startPage: 2,
            endPage: 4,
            copies: 1,
            colorMode: "black_and_white",
            paperSize: "a4",
          },
        ],
      } as ClaimedJob;

      // Generate presliced spool document
      const preslicedResult = await presliceJobDocument(multiSource, sliceJob.id, sliceJob.pagesConfig);
      expect(preslicedResult).toBeTruthy();
      expect(fs.existsSync(preslicedResult!)).toBe(true);

      let submittedPath = "";
      mocks.execute.mockImplementation((_file, args, _options, callback) => {
        submittedPath = args.at(-1);
        callback(null, "", "");
      });

      const printResult = await prepareAndPrintDocument(multiSource, sliceJob, printerName, undefined, {
        includeSeparatorPage: false,
      });

      expect(printResult.success).toBe(true);
      expect(printResult.pagesSubmitted).toBe(3);
      // Confirmed: SumatraPDF was called with the pre-sliced path directly
      expect(submittedPath).toBe(preslicedResult);
    });

    it("bypasses full-job presliced document when pagesConfigOverride is provided", async () => {
      const multiDoc = await PDFDocument.create();
      for (let i = 0; i < 5; i++) multiDoc.addPage();
      const multiSource = path.join(directory, "multi_override.pdf");
      fs.writeFileSync(multiSource, await multiDoc.save());

      const sliceJob = {
        id: "job-slice-override",
        orderId: "order-slice-override",
        totalPages: 5,
        pagesConfig: [
          {
            startPage: 1,
            endPage: 5,
            copies: 1,
            colorMode: "black_and_white",
            paperSize: "a4",
          },
        ],
      } as ClaimedJob;

      // Generate presliced spool document for full job
      const preslicedResult = await presliceJobDocument(multiSource, sliceJob.id, sliceJob.pagesConfig);
      expect(preslicedResult).toBeTruthy();

      let submittedPath = "";
      mocks.execute.mockImplementation((_file, args, _options, callback) => {
        submittedPath = args.at(-1);
        callback(null, "", "");
      });

      // Call prepareAndPrintDocument with pagesConfigOverride for page 3 only
      const printResult = await prepareAndPrintDocument(
        multiSource,
        sliceJob,
        printerName,
        [{ startPage: 3, endPage: 3, copies: 1, colorMode: "black_and_white", paperSize: "a4" }],
        { includeSeparatorPage: false },
      );

      expect(printResult.success).toBe(true);
      expect(printResult.pagesSubmitted).toBe(1);
      // Confirmed: pre-sliced path for full 5 pages was NOT used; custom slice of 1 page was used
      expect(submittedPath).not.toBe(preslicedResult);
    });

    it("wakes up target printer proactively", async () => {
      const woke = await proactiveWarmupPrinter(printerName);
      expect(woke).toBe(true);
    });

    it("cleans old spool files without error", () => {
      expect(() => cleanSpoolDirectory(0)).not.toThrow();
    });

    it("serializes submissions to the same printer in strict FIFO order", async () => {
      const order: number[] = [];
      const task1 = submitToPrinterSerialized("HP LaserJet", async () => {
        await new Promise((r) => setTimeout(r, 40));
        order.push(1);
        return 1;
      });
      const task2 = submitToPrinterSerialized("HP LaserJet", async () => {
        await new Promise((r) => setTimeout(r, 10));
        order.push(2);
        return 2;
      });
      const task3 = submitToPrinterSerialized("HP LaserJet", async () => {
        order.push(3);
        return 3;
      });

      const [r1, r2, r3] = await Promise.all([task1, task2, task3]);
      expect(order).toEqual([1, 2, 3]);
      expect([r1, r2, r3]).toEqual([1, 2, 3]);
    });

    it("does not let a failed serialized print task block or poison subsequent tasks", async () => {
      const executed: string[] = [];
      const failingTask = submitToPrinterSerialized("Canon G2000", async () => {
        executed.push("failed");
        throw new Error("Spooler error");
      });

      const subsequentTask = submitToPrinterSerialized("Canon G2000", async () => {
        executed.push("recovered");
        return "success";
      });

      await expect(failingTask).rejects.toThrow("Spooler error");
      const result = await subsequentTask;
      expect(result).toBe("success");
      expect(executed).toEqual(["failed", "recovered"]);
    });

    it("allows different printers to spool in parallel", async () => {
      const completed: string[] = [];
      const taskA = submitToPrinterSerialized("Printer A", async () => {
        await new Promise((r) => setTimeout(r, 50));
        completed.push("A");
      });
      const taskB = submitToPrinterSerialized("Printer B", async () => {
        await new Promise((r) => setTimeout(r, 10));
        completed.push("B");
      });

      await Promise.all([taskA, taskB]);
      expect(completed).toEqual(["B", "A"]);
    });

    it("retries print submission and succeeds if first attempt fails", async () => {
      let callCount = 0;
      mocks.execute.mockImplementation((_file, _args, _options, callback) => {
        callCount++;
        if (callCount === 1) {
          callback(new Error("Spooler momentarily busy"));
        } else {
          callback(null, "", "");
        }
      });

      const result = await prepareAndPrintDocument(source, job, printerName);
      expect(result.success).toBe(true);
      expect(result.status).toBe("PRINT_SUBMITTED");
      expect(callCount).toBe(2);
    });

    it("handles optimistic printer wake-up safely without error", () => {
      expect(() => {
        wakeWindowsPrinterOptimistic(printerName);
        wakeWindowsPrinterOptimistic(printerName);
      }).not.toThrow();
    });

    it("uses 1-based printed sequence index for manual duplex custom page ranges (e.g. Pages 2-3)", async () => {
      const threePageSource = path.join(directory, "three_pages_custom.pdf");
      const threePdf = await PDFDocument.create();
      threePdf.addPage([200, 300]); // Page 1
      threePdf.addPage([210, 310]); // Page 2 (Printed #1 - Front)
      threePdf.addPage([220, 320]); // Page 3 (Printed #2 - Back)
      fs.writeFileSync(threePageSource, await threePdf.save());

      const customOddJob = {
        id: "job-custom-odd-2-3",
        totalPages: 2,
        duplexStep: "odd",
        isLastJobForOrder: false,
        pagesConfig: [{ startPage: 2, endPage: 3, colorMode: "black_and_white", paperSize: "a4", sideMode: "double_sided" }],
      } as ClaimedJob;

      let oddWidths: number[] = [];
      mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
        const doc = await PDFDocument.load(fs.readFileSync(args.at(-1)));
        oddWidths = doc.getPages().map((p) => p.getWidth());
        callback(null, "", "");
      });

      const oddRes = await prepareAndPrintDocument(threePageSource, customOddJob, printerName);
      expect(oddRes.success).toBe(true);
      expect(oddWidths).toEqual([210]); // Page 2 printed on front, NOT Page 3!

      const customEvenJob = {
        id: "job-custom-even-2-3",
        totalPages: 2,
        duplexStep: "even",
        isLastJobForOrder: false,
        pagesConfig: [{ startPage: 2, endPage: 3, colorMode: "black_and_white", paperSize: "a4", sideMode: "double_sided" }],
      } as ClaimedJob;

      let evenWidths: number[] = [];
      mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
        const doc = await PDFDocument.load(fs.readFileSync(args.at(-1)));
        evenWidths = doc.getPages().map((p) => p.getWidth());
        callback(null, "", "");
      });

      const evenRes = await prepareAndPrintDocument(threePageSource, customEvenJob, printerName);
      expect(evenRes.success).toBe(true);
      expect(evenWidths).toEqual([220]); // Page 3 printed on back!
    });

    it("isolates a single corrupt PDF in prepareAndPrintBatch and still prints healthy files sequentially", async () => {
      const p1 = path.join(directory, "seq_good_1.pdf");
      const p2Bad = path.join(directory, "seq_bad_2.pdf");
      const p3 = path.join(directory, "seq_good_3.pdf");

      const d1 = await PDFDocument.create();
      d1.addPage([200, 300]);
      fs.writeFileSync(p1, await d1.save());

      fs.writeFileSync(p2Bad, Buffer.from("NOT_A_VALID_PDF_BYTES"));

      const d3 = await PDFDocument.create();
      d3.addPage([250, 350]);
      fs.writeFileSync(p3, await d3.save());

      let mergedWidths: number[] = [];
      mocks.execute.mockImplementation(async (_file, args, _options, callback) => {
        const merged = await PDFDocument.load(fs.readFileSync(args.at(-1)));
        mergedWidths = merged.getPages().map((p) => p.getWidth());
        callback(null, "", "");
      });

      const batchItems = [
        { id: "seq-ok-1", sourcePath: p1, name: "1.pdf" },
        { id: "seq-bad-2", sourcePath: p2Bad, name: "2_bad.pdf" },
        { id: "seq-ok-3", sourcePath: p3, name: "3.pdf" },
      ].map((x) => ({
        sourcePath: x.sourcePath,
        job: {
          id: x.id,
          orderId: "order-isolate",
          documentId: x.id,
          shopId: "shop-1",
          totalPages: 1,
          totalAmount: 1,
          currency: "INR",
          printAttempts: 1,
          maxAttempts: 3,
          claimedAt: new Date().toISOString(),
          claimExpiresAt: new Date().toISOString(),
          defaultPrinter: printerName,
          document: {
            id: x.id,
            storagePath: x.sourcePath,
            originalFilename: x.name,
            mimeType: "application/pdf",
            sizeBytes: 100,
            pageCount: 1,
          },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4", sideMode: "single_sided" }],
        } as ClaimedJob,
      }));

      const res = await prepareAndPrintBatch(batchItems, printerName, { includeSeparatorPage: false });
      expect(res.success).toBe(true);
      expect(res.pagesSubmitted).toBe(2);
      expect(res.failedItems).toHaveLength(1);
      expect(res.failedItems?.[0].jobId).toBe("seq-bad-2");
      expect(mergedWidths).toEqual([200, 250]);
    });
  });
});
