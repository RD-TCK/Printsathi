import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  download: vi.fn(),
  submit: vi.fn(),
  complete: vi.fn(),
  failure: vi.fn(),
  print: vi.fn(),
  printBatch: vi.fn(),
  approve: vi.fn(),
  findBestPrinter: vi.fn(),
  saveConfig: vi.fn(),
  waitForPhysicalPrintCompletion: vi.fn().mockResolvedValue({ completed: true }),
  cacheFileExists: false,
}));
vi.mock("./config", () => ({
  loadConfig: () => ({ serverUrl: "http://localhost:3000", agentToken: "test", selectedPrinter: null }),
  isConfigPaired: () => true,
  saveConfig: (...args: any[]) => mocks.saveConfig(...args),
  clearConfig: vi.fn(),
  getDocumentCacheDirectory: () => "C:\\fake\\cache",
  cleanDocumentCache: vi.fn(),
}));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), getRecentLogs: () => [] },
}));
vi.mock("./client", () => ({
  AgentApiClient: class {
    claimNextJob = mocks.claim;
    downloadDocument = mocks.download;
    reportSubmit = mocks.submit;
    reportComplete = mocks.complete;
    reportFailure = mocks.failure;
    approveCounterOrder = mocks.approve;
  },
}));
vi.mock("./printer-discovery", () => ({
  discoverWindowsPrinters: async () => [
    { name: "Test physical printer", status: "online", capabilities: { colorSupport: false, duplexSupport: false } },
  ],
  findDefaultPrinter: () => ({ name: "Test physical printer", capabilities: { colorSupport: false, duplexSupport: false } }),
  findBestPrinterForJob: (...args: any[]) => mocks.findBestPrinter(...args),
  isPhysicalPrinter: () => true,
}));
vi.mock("./print-executor", () => ({
  prepareAndPrintDocument: mocks.print,
  prepareAndPrintBatch: mocks.printBatch,
  waitForPhysicalPrintCompletion: mocks.waitForPhysicalPrintCompletion,
  getAllPrinterQueueCounts: vi.fn().mockResolvedValue({}),
  resetPrinterSpoolQueue: vi.fn(),
  proactiveWarmupPrinter: vi.fn(),
}));
vi.mock("node:fs", () => ({
  default: {
    existsSync: (p: string) => {
      if (typeof p === "string" && p.includes("cache")) return mocks.cacheFileExists;
      return true;
    },
    statSync: () => ({ size: 1024 }),
    mkdirSync: () => {},
    unlinkSync: () => {},
  },
}));
import { AgentDaemon } from "./daemon";

async function processJob(configure?: (daemon: AgentDaemon) => void) {
  const daemon = new AgentDaemon();
  if (configure) configure(daemon);
  await (daemon as unknown as { pollAndProcessNextJob(): Promise<void> }).pollAndProcessNextJob();
  return daemon;
}

describe("automatic dispatch safety", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.cacheFileExists = false;
    mocks.saveConfig.mockImplementation((update: Record<string, unknown>) => ({
      serverUrl: "http://localhost:3000",
      agentToken: "test",
      selectedPrinter: null,
      ...update,
    }));
    mocks.claim.mockResolvedValue({
      id: "job-123456",
      orderId: "order-123456",
      defaultPrinter: null,
      document: { id: "document-123456", originalFilename: "test.pdf", pageCount: 2 },
      pagesConfig: [{ startPage: 1, endPage: 2, colorMode: "black_and_white", paperSize: "a4" }],
    });
    mocks.download.mockResolvedValue(undefined);
    mocks.submit.mockResolvedValue(true);
    mocks.complete.mockResolvedValue(true);
    mocks.waitForPhysicalPrintCompletion.mockResolvedValue({ completed: true });
    mocks.failure.mockResolvedValue(true);
    mocks.print.mockResolvedValue({ success: true, pagesSubmitted: 2 });
    mocks.printBatch.mockResolvedValue({ success: true, pagesSubmitted: 4 });
    mocks.findBestPrinter.mockImplementation((_printers: any, req: any) => {
      if (req?.colorMode === "color" && !req?.allowMonoFallbackForColor) {
        return null;
      }
      return { name: "Test physical printer", capabilities: { colorSupport: false, duplexSupport: false } };
    });
  });

  it("persists dispatch before sending the customer's settings to the printer", async () => {
    await processJob();
    expect(mocks.submit.mock.invocationCallOrder[0]).toBeLessThan(mocks.print.mock.invocationCallOrder[0]);
    expect(mocks.print.mock.calls[0][3]).toEqual([
      { startPage: 1, endPage: 2, colorMode: "black_and_white", paperSize: "a4" },
    ]);
    expect(mocks.waitForPhysicalPrintCompletion).toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith("job-123456");
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it("does not print and allows retry when dispatch acknowledgement fails", async () => {
    mocks.submit.mockRejectedValue(new Error("Connection lost"));
    await processJob();
    expect(mocks.print).not.toHaveBeenCalled();
    expect(mocks.failure).toHaveBeenCalledWith("job-123456", "Connection lost", true);
  });

  it("never automatically retries after the renderer starts", async () => {
    mocks.print.mockResolvedValue({ success: false, errorMessage: "Partial output" });
    await processJob();
    expect(mocks.failure).toHaveBeenCalledWith("job-123456", "Partial output", false);
  });

  it("allows retrying a failed download before dispatch", async () => {
    mocks.download.mockRejectedValue(new Error("Download failed"));
    await processJob();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.print).not.toHaveBeenCalled();
    expect(mocks.failure).toHaveBeenCalledWith("job-123456", "Download failed", true);
  });

  it("prints directly from local cache when present without cloud download", async () => {
    mocks.cacheFileExists = true;
    await processJob();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.submit).toHaveBeenCalled();
    expect(mocks.print).toHaveBeenCalled();
  });

  it("omits separator page in prepareAndPrintDocument for intermediate jobs in a multi-file order", async () => {
    mocks.claim.mockResolvedValue({
      id: "job-multi-1",
      orderId: "order-multi",
      isLastJobForOrder: false,
      defaultPrinter: null,
      document: { id: "doc-1", originalFilename: "file1.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    });
    await processJob();
    expect(mocks.print).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "job-multi-1", isLastJobForOrder: false }),
      expect.any(String),
      expect.any(Array),
      expect.objectContaining({ includeSeparatorPage: false }),
    );
  });

  it("appends separator page in prepareAndPrintDocument on the last job in a multi-file order when enabled", async () => {
    mocks.claim.mockResolvedValue({
      id: "job-multi-6",
      orderId: "order-multi",
      isLastJobForOrder: true,
      defaultPrinter: null,
      document: { id: "doc-6", originalFilename: "file6.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    });
    await processJob((d) => {
      (d as unknown as { config: { enableSeparatorPage: boolean } }).config.enableSeparatorPage = true;
    });
    expect(mocks.print).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "job-multi-6", isLastJobForOrder: true }),
      expect.any(String),
      expect.any(Array),
      expect.objectContaining({ includeSeparatorPage: true }),
    );
  });

  it("prints continuous batch when siblingJobs are returned for multi-file order", async () => {
    mocks.claim.mockResolvedValue({
      id: "job-pic-1",
      orderId: "order-pics",
      defaultPrinter: null,
      document: { id: "doc-1", originalFilename: "pic1.jpg", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
      siblingJobs: [
        {
          id: "job-pic-2",
          orderId: "order-pics",
          defaultPrinter: null,
          document: { id: "doc-2", originalFilename: "pic2.jpg", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
        },
        {
          id: "job-pic-3",
          orderId: "order-pics",
          defaultPrinter: null,
          document: { id: "doc-3", originalFilename: "pic3.jpg", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
        },
        {
          id: "job-pic-4",
          orderId: "order-pics",
          defaultPrinter: null,
          document: { id: "doc-4", originalFilename: "pic4.jpg", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
        },
      ],
    });

    await processJob();

    // Verify prepareAndPrintBatch was called with all 4 jobs in 1 continuous spool operation
    expect(mocks.printBatch).toHaveBeenCalledTimes(1);
    expect(mocks.printBatch).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ job: expect.objectContaining({ id: "job-pic-1" }) }),
        expect.objectContaining({ job: expect.objectContaining({ id: "job-pic-2" }) }),
        expect.objectContaining({ job: expect.objectContaining({ id: "job-pic-3" }) }),
        expect.objectContaining({ job: expect.objectContaining({ id: "job-pic-4" }) }),
      ]),
      expect.any(String),
      expect.objectContaining({ includeSeparatorPage: true }),
    );
    // Verify reportSubmit was called for all 4 jobs
    expect(mocks.submit).toHaveBeenCalledWith("job-pic-1", expect.any(String), undefined);
    expect(mocks.submit).toHaveBeenCalledWith("job-pic-2", expect.any(String), undefined);
    expect(mocks.submit).toHaveBeenCalledWith("job-pic-3", expect.any(String), undefined);
    expect(mocks.submit).toHaveBeenCalledWith("job-pic-4", expect.any(String), undefined);
    // Verify reportComplete was called for all 4 jobs
    expect(mocks.complete).toHaveBeenCalledWith("job-pic-1");
    expect(mocks.complete).toHaveBeenCalledWith("job-pic-2");
    expect(mocks.complete).toHaveBeenCalledWith("job-pic-3");
    expect(mocks.complete).toHaveBeenCalledWith("job-pic-4");
    // Verify physical print completion was monitored once for the whole continuous batch
    expect(mocks.waitForPhysicalPrintCompletion).toHaveBeenCalledTimes(1);
  });

  it("skips physical print queue wait on intermediate single jobs to prevent motor spin-down", async () => {
    mocks.claim.mockResolvedValue({
      id: "job-intermediate",
      orderId: "order-multi",
      isLastJobForOrder: false,
      defaultPrinter: null,
      document: { id: "doc-inter", originalFilename: "file.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    });
    await processJob();
    expect(mocks.waitForPhysicalPrintCompletion).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith("job-intermediate");
  });

  it("dispatches instantly via atomic claimedJob returned on approveCounterOrder (zero-latency fast path)", async () => {
    const daemon = new AgentDaemon();
    mocks.approve.mockResolvedValue({
      success: true,
      claimedJob: {
        id: "job-fast-1",
        orderId: "order-fast",
        defaultPrinter: null,
        document: { id: "doc-fast-1", originalFilename: "instant.pdf", pageCount: 1 },
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
      },
    });

    await daemon.approveCounterOrder("order-fast", "all");

    // Fast-path: immediately submitted & printed without polling or calling claimNextJob!
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.submit).toHaveBeenCalledWith("job-fast-1", "Test physical printer", undefined);
    expect(mocks.print).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "job-fast-1" }),
      "Test physical printer",
      expect.any(Array),
      expect.any(Object),
    );
    expect(mocks.complete).toHaveBeenCalledWith("job-fast-1");
  });

  it("splits multi-job order: prints B&W jobs and holds Color job when shop lacks color printer", async () => {
    mocks.claim.mockResolvedValue({
      id: "job-bw-1",
      orderId: "order-split",
      defaultPrinter: null,
      document: { id: "doc-bw-1", originalFilename: "notes.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
      siblingJobs: [
        {
          id: "job-color-1",
          orderId: "order-split",
          defaultPrinter: null,
          document: { id: "doc-color-1", originalFilename: "photo.jpg", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" }],
        },
        {
          id: "job-bw-2",
          orderId: "order-split",
          defaultPrinter: null,
          document: { id: "doc-bw-2", originalFilename: "doc2.pdf", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
        },
      ],
    });

    await processJob();

    // 1. Ready B&W jobs (job-bw-1 and job-bw-2) are batched and printed on the mono printer!
    expect(mocks.printBatch).toHaveBeenCalledTimes(1);
    expect(mocks.printBatch).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ job: expect.objectContaining({ id: "job-bw-1" }) }),
        expect.objectContaining({ job: expect.objectContaining({ id: "job-bw-2" }) }),
      ]),
      "Test physical printer",
      expect.any(Object),
    );

    // 2. Both B&W jobs are submitted and marked complete
    expect(mocks.submit).toHaveBeenCalledWith("job-bw-1", "Test physical printer", undefined);
    expect(mocks.submit).toHaveBeenCalledWith("job-bw-2", "Test physical printer", undefined);
    expect(mocks.complete).toHaveBeenCalledWith("job-bw-1");
    expect(mocks.complete).toHaveBeenCalledWith("job-bw-2");

    // 3. Color job was held and reported to server as held, NEVER submitted or completed in B&W!
    expect(mocks.submit).not.toHaveBeenCalledWith("job-color-1", expect.any(String), undefined);
    expect(mocks.complete).not.toHaveBeenCalledWith("job-color-1");
    expect(mocks.failure).toHaveBeenCalledWith(
      "job-color-1",
      expect.stringContaining("No free compatible Color printer is available"),
      true,
    );
  });

  it("prints held color job on monochrome printer when Force Print is approved", async () => {
    const daemon = new AgentDaemon();
    mocks.approve.mockResolvedValue({
      success: true,
      claimedJob: {
        id: "job-color-1",
        orderId: "order-split",
        defaultPrinter: null,
        document: { id: "doc-color-1", originalFilename: "photo.jpg", pageCount: 1 },
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" }],
      },
    });

    // Shopkeeper clicks Force Print
    await daemon.approveCounterOrder("order-split", "all", { forcePrint: true });

    // On Force Print, mono fallback is allowed, so color job prints on the mono printer
    expect(mocks.submit).toHaveBeenCalledWith("job-color-1", "Test physical printer", undefined);
    expect(mocks.print).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "job-color-1", allowMonoFallback: true }),
      "Test physical printer",
      expect.any(Array),
      expect.any(Object),
    );
    expect(mocks.complete).toHaveBeenCalledWith("job-color-1");
  });

  it("splits single-job multi-page document: prints B&W pages and holds Color page on mono shop", async () => {
    mocks.claim.mockResolvedValue({
      id: "job-mixed-doc",
      orderId: "order-mixed",
      defaultPrinter: null,
      document: { id: "doc-mixed", originalFilename: "mixed.pdf", pageCount: 2 },
      pagesConfig: [
        { startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" },
        { startPage: 2, endPage: 2, colorMode: "black_and_white", paperSize: "a4" },
      ],
    });

    await processJob();

    // 1. Page 2 (B&W) prints on the mono printer!
    expect(mocks.print).toHaveBeenCalledTimes(1);
    expect(mocks.print).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "job-mixed-doc" }),
      "Test physical printer",
      [{ startPage: 2, endPage: 2, colorMode: "black_and_white", paperSize: "a4" }],
      expect.any(Object),
    );

    // 2. Job is submitted to printer
    expect(mocks.submit).toHaveBeenCalledWith("job-mixed-doc", "Test physical printer", undefined);

    // 3. Color page is held and reported to server as held
    expect(mocks.complete).not.toHaveBeenCalledWith("job-mixed-doc");
    expect(mocks.failure).toHaveBeenCalledWith(
      "job-mixed-doc",
      expect.stringContaining("Black & White page(s) printed. Color page(s) held"),
      true,
    );
  });

  it("prints all pages of mixed document on mono printer when Force Print is approved", async () => {
    const daemon = new AgentDaemon();
    mocks.approve.mockResolvedValue({
      success: true,
      claimedJob: {
        id: "job-mixed-doc",
        orderId: "order-mixed",
        defaultPrinter: null,
        document: { id: "doc-mixed", originalFilename: "mixed.pdf", pageCount: 2 },
        pagesConfig: [
          { startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" },
          { startPage: 2, endPage: 2, colorMode: "black_and_white", paperSize: "a4" },
        ],
      },
    });

    // Shopkeeper clicks Force Print
    await daemon.approveCounterOrder("order-mixed", "all", { forcePrint: true });

    // Both groups are printed on the mono printer
    expect(mocks.print).toHaveBeenCalledTimes(2);
    expect(mocks.submit).toHaveBeenCalledWith("job-mixed-doc", "Test physical printer", undefined);
    expect(mocks.complete).toHaveBeenCalledWith("job-mixed-doc");
    expect(mocks.failure).not.toHaveBeenCalled();
  });

  it("applies Switch to Color override case-insensitively and updates status immediately", async () => {
    const daemon = new AgentDaemon();
    (daemon as unknown as { discoveredPrinters: any[] }).discoveredPrinters = [
      {
        name: "HP LaserJet M1005",
        status: "offline",
        capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["A4"] },
      },
    ];

    daemon.setPrinterColorOverride("HP LaserJet M1005", true);

    const status = daemon.getStatus();
    expect(status.printerColorOverrides?.["hp laserjet m1005"]).toBe(true);
    expect(status.printers[0].capabilities?.colorSupport).toBe(true);
    expect(status.printers[0].isColorUserOverride).toBe(true);

    // Toggling back to B&W immediately removes Color capability so routing stays consistent
    daemon.setPrinterColorOverride("HP LaserJet M1005", false);
    const afterBw = daemon.getStatus();
    expect(afterBw.printerColorOverrides?.["hp laserjet m1005"]).toBe(false);
    expect(afterBw.printers[0].capabilities?.colorSupport).toBe(false);
  });

  it("never falls back a B&W job to Color printers in daemon routing", async () => {
    mocks.findBestPrinter.mockImplementation((_printers: any, req: any) => {
      if (req?.colorMode === "black_and_white" && req?.allowColorFallbackForMono === false) {
        return null;
      }
      return { name: "Epson Color", capabilities: { colorSupport: true } };
    });

    await processJob();

    expect(mocks.findBestPrinter).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        colorMode: "black_and_white",
        allowColorFallbackForMono: false,
        loadBalancePools: true,
      }),
    );
    expect(mocks.print).not.toHaveBeenCalled();
    expect(mocks.failure).toHaveBeenCalledWith(
      "job-123456",
      expect.stringContaining("Black & White printer"),
      true,
    );
  });

  it("normal Print & Approve never sets mono fallback and routes color print strictly to the Color printer", async () => {
    const daemon = new AgentDaemon();
    const colorPrinter = {
      name: "Epson EcoTank Color",
      status: "online" as const,
      capabilities: { colorSupport: true, duplexSupport: false, paperSizes: ["a4"] },
    };
    const bwPrinter = {
      name: "HP LaserJet M1005",
      status: "online" as const,
      isDefault: true,
      capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["a4"] },
    };
    (daemon as unknown as { discoveredPrinters: unknown[] }).discoveredPrinters = [bwPrinter, colorPrinter];

    mocks.findBestPrinter.mockImplementation((_printers: unknown[], req: { colorMode?: string }) => {
      if (req?.colorMode === "color") return colorPrinter;
      return bwPrinter;
    });

    mocks.approve.mockResolvedValue({
      success: true,
      claimedJob: {
        id: "job-color-normal",
        orderId: "order-color-normal",
        defaultPrinter: "HP LaserJet M1005",
        document: { id: "doc-color-normal", originalFilename: "poster.pdf", pageCount: 1 },
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" }],
      },
    });

    await daemon.approveCounterOrder("order-color-normal", "all");

    expect(mocks.findBestPrinter).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        colorMode: "color",
        allowMonoFallbackForColor: false,
      }),
    );
    expect(mocks.submit).toHaveBeenCalledWith("job-color-normal", "Epson EcoTank Color", undefined);
    expect(mocks.print).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: "job-color-normal" }),
      "Epson EcoTank Color",
      expect.any(Array),
      expect.any(Object),
    );
    expect(mocks.complete).toHaveBeenCalledWith("job-color-normal");
  });

  it("holds color job on normal Print & Approve when only B&W printer is connected, and still prefers Color printer on Force Print when available", async () => {
    const daemon = new AgentDaemon();
    mocks.approve.mockResolvedValue({
      success: true,
      claimedJob: {
        id: "job-color-only",
        orderId: "order-color-hold",
        defaultPrinter: null,
        document: { id: "doc-c", originalFilename: "color.pdf", pageCount: 1 },
        pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "color", paperSize: "a4" }],
      },
    });

    // Normal Print & Approve without Force Print holds instead of silently printing B&W
    await daemon.approveCounterOrder("order-color-hold", "all");
    expect(mocks.print).not.toHaveBeenCalled();
    expect(mocks.failure).toHaveBeenCalledWith(
      "job-color-only",
      expect.stringContaining("No free compatible Color printer is available"),
      true,
    );

    // On Force Print, still requests colorMode: "color" with allowMonoFallbackForColor: true so Color printer wins if present
    const colorPrinter = {
      name: "Canon Color",
      status: "online" as const,
      capabilities: { colorSupport: true, duplexSupport: false },
    };
    mocks.findBestPrinter.mockImplementation((_printers: unknown[], req: { colorMode?: string }) =>
      req?.colorMode === "color" ? colorPrinter : null,
    );
    await daemon.approveCounterOrder("order-color-hold", "all", { forcePrint: true });
    expect(mocks.findBestPrinter).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        colorMode: "color",
        allowMonoFallbackForColor: true,
      }),
    );
    expect(mocks.submit).toHaveBeenCalledWith("job-color-only", "Canon Color", undefined);
  });

  it("queues and prints second PDF cleanly when the only matching printer is busy printing first PDF (no Print Held)", async () => {
    const daemon = new AgentDaemon();
    const bwPrinter = {
      name: "HP LaserJet M1005",
      status: "online" as const,
      isDefault: true,
      capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["a4"] },
    };
    const colorPrinter = {
      name: "Epson EcoTank Color",
      status: "online" as const,
      capabilities: { colorSupport: true, duplexSupport: false, paperSizes: ["a4"] },
    };
    const internals = daemon as unknown as {
      isRunning: boolean;
      discoveredPrinters: unknown[];
      executeClaimedJob: (job: unknown, onRouted?: () => void) => Promise<boolean>;
    };
    internals.isRunning = true;
    internals.discoveredPrinters = [bwPrinter, colorPrinter];

    mocks.findBestPrinter.mockImplementation(
      (_printers: unknown[], req: { colorMode?: string; busyPrinters?: Set<string> }) => {
        const busy = req?.busyPrinters || new Set<string>();
        if (req?.colorMode === "black_and_white" && !busy.has(bwPrinter.name.toLowerCase())) {
          return bwPrinter;
        }
        return null;
      },
    );

    let finishFirstPrint!: () => void;
    const firstPrintGate = new Promise<void>((resolve) => {
      finishFirstPrint = resolve;
    });

    mocks.print.mockImplementationOnce(async () => {
      await firstPrintGate;
      return { success: true, pagesSubmitted: 1 };
    });
    mocks.print.mockImplementationOnce(async () => ({ success: true, pagesSubmitted: 1 }));

    const job1 = {
      id: "job-pdf-1",
      orderId: "order-pdf-1",
      defaultPrinter: "HP LaserJet M1005",
      document: { id: "doc-pdf-1", originalFilename: "first.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    };
    const job2 = {
      id: "job-pdf-2",
      orderId: "order-pdf-2",
      defaultPrinter: "HP LaserJet M1005",
      document: { id: "doc-pdf-2", originalFilename: "second.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    };

    const p1 = internals.executeClaimedJob(job1);
    await vi.waitFor(() => expect(mocks.submit).toHaveBeenCalledWith("job-pdf-1", "HP LaserJet M1005", undefined));

    // Dispatch second B&W PDF while HP LaserJet is busy printing the first PDF
    const p2 = internals.executeClaimedJob(job2);
    await new Promise((r) => setTimeout(r, 25));

    // Must wait cleanly instead of failing/holding job-pdf-2
    expect(mocks.failure).not.toHaveBeenCalled();

    finishFirstPrint();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(true);
    expect(r2).toBe(true);
    expect(mocks.failure).not.toHaveBeenCalled();
    expect(mocks.complete).toHaveBeenCalledWith("job-pdf-1");
    expect(mocks.complete).toHaveBeenCalledWith("job-pdf-2");
    internals.isRunning = false;
  });

  it("enforces strict per-token printer lock across sequential jobs of the same order instead of splitting across printers", async () => {
    const daemon = new AgentDaemon();
    const bw1 = {
      name: "HP B&W 1",
      status: "online" as const,
      isDefault: true,
      capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["a4"] },
    };
    const bw2 = {
      name: "HP B&W 2",
      status: "online" as const,
      isDefault: false,
      capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["a4"] },
    };
    const internals = daemon as unknown as {
      discoveredPrinters: unknown[];
      executeClaimedJob: (job: unknown, onRouted?: () => void) => Promise<boolean>;
    };
    internals.discoveredPrinters = [bw1, bw2];

    // Mock load-balanced routing: returns HP B&W 1 first, would rotate to HP B&W 2 unless requiredPrinterName locks it
    mocks.findBestPrinter.mockImplementation(
      (_printers: unknown[], req: { requiredPrinterName?: string | null; lastUsedOrder?: Map<string, number> }) => {
        if (req?.requiredPrinterName) {
          return [bw1, bw2].find((p) => p.name.toLowerCase() === req.requiredPrinterName!.toLowerCase()) || null;
        }
        const used1 = req?.lastUsedOrder?.get(bw1.name.toLowerCase()) || 0;
        return used1 > 0 ? bw2 : bw1;
      },
    );

    const tokenOrderJob1 = {
      id: "token-job-1",
      orderId: "token-order-99",
      defaultPrinter: "HP B&W 1",
      document: { id: "tdoc-1", originalFilename: "part1.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    };
    const tokenOrderJob2 = {
      id: "token-job-2",
      orderId: "token-order-99",
      defaultPrinter: "HP B&W 1",
      document: { id: "tdoc-2", originalFilename: "part2.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
    };

    await internals.executeClaimedJob(tokenOrderJob1);
    await internals.executeClaimedJob(tokenOrderJob2);

    // Both jobs of token-order-99 MUST print on HP B&W 1, never splitting onto HP B&W 2
    expect(mocks.submit).toHaveBeenNthCalledWith(1, "token-job-1", "HP B&W 1", undefined);
    expect(mocks.submit).toHaveBeenNthCalledWith(2, "token-job-2", "HP B&W 1", undefined);
  });

  it("binds mixed simplex + duplex B&W files in the same token strictly onto the duplex-capable B&W printer", async () => {
    const daemon = new AgentDaemon();
    const simplexBw = {
      name: "HP Simplex",
      status: "online" as const,
      isDefault: true,
      capabilities: { colorSupport: false, duplexSupport: false, paperSizes: ["a4"] },
    };
    const duplexBw = {
      name: "Brother Duplex",
      status: "online" as const,
      isDefault: false,
      capabilities: { colorSupport: false, duplexSupport: true, paperSizes: ["a4"] },
    };
    const internals = daemon as unknown as {
      discoveredPrinters: unknown[];
      executeClaimedJob: (job: unknown) => Promise<boolean>;
    };
    internals.discoveredPrinters = [simplexBw, duplexBw];

    mocks.findBestPrinter.mockImplementation((printers: typeof internals.discoveredPrinters, req: { requiresDuplex?: boolean }) => {
      const list = printers as Array<typeof simplexBw>;
      if (req?.requiresDuplex) {
        return list.find((p) => p.capabilities.duplexSupport) || null;
      }
      return list[0] || null;
    });

    const mixedTokenOrder = {
      id: "mix-doc-1",
      orderId: "order-mixed-duplex",
      defaultPrinter: "HP Simplex",
      document: { id: "mdoc-1", originalFilename: "cover.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4", sideMode: "single_sided" }],
      siblingJobs: [
        {
          id: "mix-doc-2",
          orderId: "order-mixed-duplex",
          defaultPrinter: "HP Simplex",
          document: { id: "mdoc-2", originalFilename: "notes.pdf", pageCount: 2 },
          pagesConfig: [{ startPage: 1, endPage: 2, colorMode: "black_and_white", paperSize: "a4", sideMode: "double_sided" }],
        },
      ],
    };

    const ok = await internals.executeClaimedJob(mixedTokenOrder);
    expect(ok).toBe(true);
    // Entire B&W token binds strictly to Brother Duplex (simplex then duplex sub-batch, never split onto HP Simplex)
    expect(mocks.printBatch).toHaveBeenCalledTimes(2);
    expect(mocks.printBatch.mock.calls[0][1]).toBe("Brother Duplex");
    expect(mocks.printBatch.mock.calls[1][1]).toBe("Brother Duplex");
    expect(mocks.printBatch.mock.calls[0][0].map((i: { job: { id: string } }) => i.job.id)).toEqual(["mix-doc-1"]);
    expect(mocks.printBatch.mock.calls[1][0].map((i: { job: { id: string } }) => i.job.id)).toEqual(["mix-doc-2"]);
    expect(mocks.submit).toHaveBeenCalledWith("mix-doc-1", "Brother Duplex", undefined);
    expect(mocks.submit).toHaveBeenCalledWith("mix-doc-2", "Brother Duplex", undefined);
  });

  it("isolates a single broken document in a 3-file sequential batch so valid files still print in order", async () => {
    const daemon = new AgentDaemon();
    const internals = daemon as unknown as {
      executeClaimedJob: (job: unknown) => Promise<boolean>;
    };

    // Document 1 succeeds, Document 2 fails download, Document 3 succeeds
    mocks.download
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Missing corrupted stream"))
      .mockResolvedValueOnce(undefined);

    const threeFileOrder = {
      id: "seq-job-1",
      orderId: "seq-order-3",
      defaultPrinter: null,
      document: { id: "sdoc-1", originalFilename: "01.pdf", pageCount: 1 },
      pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
      siblingJobs: [
        {
          id: "seq-job-2",
          orderId: "seq-order-3",
          defaultPrinter: null,
          document: { id: "sdoc-2", originalFilename: "02_bad.pdf", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
        },
        {
          id: "seq-job-3",
          orderId: "seq-order-3",
          defaultPrinter: null,
          document: { id: "sdoc-3", originalFilename: "03.pdf", pageCount: 1 },
          pagesConfig: [{ startPage: 1, endPage: 1, colorMode: "black_and_white", paperSize: "a4" }],
        },
      ],
    };

    const ok = await internals.executeClaimedJob(threeFileOrder);
    expect(ok).toBe(true);
    // Only broken file failed; files 1 and 3 printed in sequence and completed
    expect(mocks.failure).toHaveBeenCalledTimes(1);
    expect(mocks.failure).toHaveBeenCalledWith("seq-job-2", expect.stringContaining("Missing corrupted stream"), true);
    expect(mocks.complete).toHaveBeenCalledWith("seq-job-1");
    expect(mocks.complete).toHaveBeenCalledWith("seq-job-3");
    const printedIds = (mocks.printBatch.mock.calls[0][0] as Array<{ job: { id: string } }>).map((x) => x.job.id);
    expect(printedIds).toEqual(["seq-job-1", "seq-job-3"]);
  });
});

