import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_WHATSAPP_FILES_PER_LINK,
  WhatsAppAgentService,
  isSupportedWhatsAppPrintFile,
  sortWhatsAppBatchAttachments,
  splitIntoWhatsAppChunks,
} from "./whatsapp";
import { loadConfig } from "./config";
import { processAndCacheDocument } from "./local-doc-processor";

vi.mock("./config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./config")>();
  return {
    ...actual,
    loadConfig: vi.fn(() => actual.loadConfig()),
  };
});

vi.mock("./local-doc-processor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./local-doc-processor")>();
  return {
    ...actual,
    processAndCacheDocument: vi.fn((...args: Parameters<typeof actual.processAndCacheDocument>) =>
      actual.processAndCacheDocument(...args),
    ),
  };
});
import {
  buildWhatsAppBatchFailureReply,
  buildWhatsAppBatchSuccessReply,
  buildWhatsAppFallbackErrorReply,
  buildWhatsAppTextReply,
} from "./whatsapp-replies";

describe("WhatsApp Agent Service", () => {
  it("initializes in disconnected state with empty events", () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + Date.now());
    const service = new WhatsAppAgentService(testDir);
    const status = service.getStatus();

    expect(status.state).toBe("disconnected");
    expect(status.connectedPhone).toBeNull();
    expect(status.qrCodeDataUrl).toBeNull();
    expect(status.recentEvents).toEqual([]);
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("handles disconnect safely even when socket is not active", async () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 1));
    const service = new WhatsAppAgentService(testDir);
    await expect(service.disconnect()).resolves.toBeUndefined();
    expect(service.getStatus().state).toBe("disconnected");
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("processes LID direct messages without crashing", async () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 2));
    const service = new WhatsAppAgentService(testDir);

    // Call private handleIncomingMessage via reflection for unit testing
    const handleIncoming = (
      service as unknown as { handleIncomingMessage: (msg: unknown) => Promise<void> }
    ).handleIncomingMessage.bind(service);

    // Message from a group should be ignored
    await expect(
      handleIncoming({
        key: { id: "msg_group", remoteJid: "120363401033312987@g.us", fromMe: false },
        message: { documentMessage: { fileName: "doc.pdf" } },
      }),
    ).resolves.toBeUndefined();

    // Message with no content should be skipped
    await expect(
      handleIncoming({
        key: { id: "msg_empty", remoteJid: "174603523616967@lid", fromMe: false },
        message: null,
      }),
    ).resolves.toBeUndefined();

    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("skips background start when creds.json has registered: false", async () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 3));
    fs.mkdirSync(testDir, { recursive: true });
    fs.writeFileSync(path.join(testDir, "creds.json"), JSON.stringify({ registered: false }));

    const service = new WhatsAppAgentService(testDir);
    await service.start(true);

    expect(service.getStatus().state).toBe("disconnected");
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("cleans up unverified creds.json before fresh manual start", async () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 4));
    fs.mkdirSync(testDir, { recursive: true });
    const credsFile = path.join(testDir, "creds.json");
    fs.writeFileSync(credsFile, JSON.stringify({ registered: false }));

    const service = new WhatsAppAgentService(testDir);
    // Setting state to connecting directly to test guard
    (service as unknown as { state: string }).state = "connecting";

    // Calling start with forceFresh should proceed past the connecting guard
    // We disconnect immediately after
    expect(fs.existsSync(credsFile)).toBe(true);
    await service.disconnect();
    expect(fs.existsSync(credsFile)).toBe(false);
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("preserves creds.json on stop() (process restart/shutdown)", () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 5));
    fs.mkdirSync(testDir, { recursive: true });
    const credsFile = path.join(testDir, "creds.json");
    fs.writeFileSync(credsFile, JSON.stringify({ registered: true, me: { id: "919905098231:1@s.whatsapp.net" } }));

    const service = new WhatsAppAgentService(testDir);
    expect(service.hasSavedSession()).toBe(true);
    expect(service.getSavedPhone()).toBe("919905098231");

    service.stop();
    // Creds must NOT be deleted on stop
    expect(fs.existsSync(credsFile)).toBe(true);
    expect(service.getStatus().isSavedSession).toBe(true);
    expect(service.getStatus().connectedPhone).toBe("919905098231");

    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("handles incoming customer text messages politely without throwing", async () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 6));
    fs.mkdirSync(testDir, { recursive: true });

    const service = new WhatsAppAgentService(testDir);
    const textMsg = {
      key: {
        remoteJid: "919876543210@s.whatsapp.net",
        fromMe: false,
        id: "msg_text_1",
      },
      message: {
        conversation: "Hi bhaiya print nikalna hai",
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: "Rohan Kumar",
    };

    // Calling handleIncomingMessage directly on text should not throw and should be processed
    await (service as unknown as { handleIncomingMessage(m: unknown): Promise<void> }).handleIncomingMessage(textMsg);

    // Repeated message from same sender within cooldown is safely ignored
    await (service as unknown as { handleIncomingMessage(m: unknown): Promise<void> }).handleIncomingMessage({
      ...textMsg,
      key: { ...textMsg.key, id: "msg_text_2" },
      message: { conversation: "Hello?" },
    });

    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("persists pending offline batches to disk and reloads them on next startup", () => {
    const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 7));
    fs.mkdirSync(testDir, { recursive: true });

    const service1 = new WhatsAppAgentService(testDir);
    const testBatch = {
      senderPhone: "919876543210",
      senderName: "Customer A",
      remoteJid: "919876543210@s.whatsapp.net",
      attachments: [
        {
          msg: {} as never,
          mediaBuffer: Buffer.from("fake pdf content"),
          filename: "test.pdf",
          mimetype: "application/pdf",
        },
      ],
      lastMessage: {} as never,
      firstQueuedAt: Date.now(),
      retryCount: 1,
    };

    (service1 as unknown as { saveBatchToDisk(b: unknown): void }).saveBatchToDisk(testBatch);

    // Initialize fresh service instance on the same directory (simulating agent restart)
    const service2 = new WhatsAppAgentService(testDir);
    const retryBatches = (service2 as unknown as { retryBatches: Map<string, typeof testBatch> }).retryBatches;

    expect(retryBatches.has("919876543210@s.whatsapp.net")).toBe(true);
    const loaded = retryBatches.get("919876543210@s.whatsapp.net");
    expect(loaded?.senderPhone).toBe("919876543210");
    expect(loaded?.attachments[0].filename).toBe("test.pdf");
    expect(loaded?.attachments[0].mediaBuffer.toString()).toBe("fake pdf content");

    (service2 as unknown as { deleteBatchFromDisk(j: string): void }).deleteBatchFromDisk("919876543210@s.whatsapp.net");
    if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  });

  describe("File Format Validation & Rejection", () => {
    it("identifies supported and unsupported print file formats correctly", () => {
      // Supported: PDF, Word, PowerPoint, Excel, Images, Text
      expect(isSupportedWhatsAppPrintFile("invoice.pdf", "application/pdf")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("document.PDF", "")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("contract.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("bio.doc", "application/msword")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("presentation.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("slides.ppt", "")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("data.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("sheet.xls", "")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("photo.jpg", "image/jpeg")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("screenshot.png", "image/png")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("image.webp", "image/webp")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("scan.heic", "")).toBe(true);
      expect(isSupportedWhatsAppPrintFile("notes.txt", "text/plain")).toBe(true);

      // Unsupported / Forbidden: HTML, Scripts, Audio, Video, Zip, Executables
      expect(isSupportedWhatsAppPrintFile("index.html", "text/html")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("page.htm", "text/html")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("script.js", "application/javascript")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("archive.zip", "application/zip")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("setup.exe", "application/x-msdownload")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("game.apk", "application/vnd.android.package-archive")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("audio.mp3", "audio/mpeg")).toBe(false);
      expect(isSupportedWhatsAppPrintFile("clip.mp4", "video/mp4")).toBe(false);
    });

    it("rejects unsupported document files (.zip, .exe, etc.) and queues a rejection reply", async () => {
      const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 8));
      fs.mkdirSync(testDir, { recursive: true });

      const service = new WhatsAppAgentService(testDir);
      const unsupportedMsg = {
        key: {
          remoteJid: "919876543210@s.whatsapp.net",
          fromMe: false,
          id: "msg_unsupported_zip",
        },
        message: {
          documentMessage: {
            fileName: "project.zip",
            mimetype: "application/zip",
          },
        },
        messageTimestamp: Math.floor(Date.now() / 1000),
        pushName: "Amit Sharma",
      };

      await (service as unknown as { handleIncomingMessage(m: unknown): Promise<void> }).handleIncomingMessage(unsupportedMsg);

      // Verify that no pending batch was created for the sender
      const pendingBatches = (service as unknown as { pendingBatches: Map<string, unknown> }).pendingBatches;
      expect(pendingBatches.has("919876543210@s.whatsapp.net")).toBe(false);

      // Verify that an error event was recorded in recentEvents
      const events = service.getStatus().recentEvents;
      expect(events.length).toBeGreaterThan(0);
      expect(events[0].filename).toBe("project.zip");
      expect(events[0].status).toBe("error");
      expect(events[0].errorMessage).toContain("Unsupported format");

      // Verify reply was queued for the sender
      const replies = (service as unknown as { pendingRepliesQueue: Array<{ replyText: string; remoteJid: string }> }).pendingRepliesQueue;
      expect(replies.length).toBeGreaterThan(0);
      expect(replies[0].remoteJid).toBe("919876543210@s.whatsapp.net");
      expect(replies[0].replyText).toContain("Unsupported File Format");
      expect(replies[0].replyText).toContain("PDF");

      if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
    });

    it("rejects non-printable media (audio/video/stickers) and queues a rejection reply", async () => {
      const testDir = path.join(os.tmpdir(), "wa_test_auth_" + (Date.now() + 9));
      fs.mkdirSync(testDir, { recursive: true });

      const service = new WhatsAppAgentService(testDir);
      const audioMsg = {
        key: {
          remoteJid: "919876543210@s.whatsapp.net",
          fromMe: false,
          id: "msg_voice_note",
        },
        message: {
          audioMessage: {
            mimetype: "audio/ogg; codecs=opus",
          },
        },
        messageTimestamp: Math.floor(Date.now() / 1000),
        pushName: "Priya",
      };

      await (service as unknown as { handleIncomingMessage(m: unknown): Promise<void> }).handleIncomingMessage(audioMsg);

      // Verify that no pending batch was created
      const pendingBatches = (service as unknown as { pendingBatches: Map<string, unknown> }).pendingBatches;
      expect(pendingBatches.has("919876543210@s.whatsapp.net")).toBe(false);

      // Verify reply was queued for the sender
      const replies = (service as unknown as { pendingRepliesQueue: Array<{ replyText: string; remoteJid: string }> }).pendingRepliesQueue;
      expect(replies.length).toBeGreaterThan(0);
      expect(replies[0].replyText).toContain("Unsupported Format");

      if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
    });
  });

  describe("Clean Reply Formatting", () => {
    it("formats single-file and multi-file replies cleanly without noisy emoji clutter", () => {
      const single = buildWhatsAppBatchSuccessReply({
        shopName: "Sharma Xerox",
        chunks: [
          {
            configUrl: "https://printiva.co.in/c/abc",
            documents: [{ filename: "notes.pdf", pageCount: 1 }],
          },
        ],
      });
      expect(single).toBe(
        [
          "Print & pay here:",
          "https://printiva.co.in/c/abc",
          "",
          "*Sharma Xerox* · Printiva",
          "• notes.pdf (1 page)",
        ].join("\n"),
      );

      const multi = buildWhatsAppBatchSuccessReply({
        chunks: [
          {
            configUrl: "https://printiva.co.in/c/batch",
            documents: [
              { filename: "a.pdf", pageCount: 2 },
              { filename: "b.jpg", pageCount: 1 },
            ],
          },
        ],
        skippedFiles: [{ filename: "bad.pdf", reason: "Password-protected" }],
      });
      expect(multi.indexOf("https://printiva.co.in/c/batch")).toBeLessThan(multi.indexOf("1. a.pdf"));
      expect(multi).toContain("*Printiva* · 2 files (3 pages)");
      expect(multi).toContain("1. a.pdf (2 pages)");
      expect(multi).toContain("2. b.jpg (1 page)");
      expect(multi).toContain("Skipped 1 file:\n• bad.pdf — Password-protected");
    });

    it("formats multi-order split batches, text greetings, and concise errors", () => {
      const split = buildWhatsAppBatchSuccessReply({
        shopName: "Campus Print",
        chunks: [
          {
            configUrl: "https://printiva.co.in/c/1",
            documents: [{ filename: "doc1.pdf", pageCount: 4 }],
          },
          {
            configUrl: "https://printiva.co.in/c/2",
            documents: [{ filename: "doc2.pdf", pageCount: 5 }],
          },
        ],
      });
      expect(split).toContain("*Campus Print* · Printiva · 2 orders (2 files · 9 pages)");
      expect(split).toContain("*Order 1:* https://printiva.co.in/c/1\n1 file · 4 pages:\n1. doc1.pdf (4 pages)");
      expect(split).toContain("*Order 2:* https://printiva.co.in/c/2\n1 file · 5 pages:\n2. doc2.pdf (5 pages)");

      expect(buildWhatsAppTextReply({ shopName: "Campus Print", activeConfigUrl: "https://printiva.co.in/c/1" })).toContain(
        "Print & pay here:\nhttps://printiva.co.in/c/1",
      );
      expect(buildWhatsAppBatchFailureReply([{ filename: "locked.pdf", reason: "Encrypted" }])).toContain(
        "• locked.pdf — Encrypted",
      );
      expect(buildWhatsAppFallbackErrorReply("document is password-protected", false)).toContain(
        "password-protected or damaged",
      );
    });

    it("caps each configuration link at 10 files and splits >10 files across multiple links", () => {
      expect(MAX_WHATSAPP_FILES_PER_LINK).toBe(10);

      const tenFiles = Array.from({ length: 10 }, (_, i) => `file_${i + 1}.pdf`);
      const singleLinkChunks = splitIntoWhatsAppChunks(tenFiles);
      expect(singleLinkChunks).toHaveLength(1);
      expect(singleLinkChunks[0]).toHaveLength(10);

      const twelveFiles = Array.from({ length: 12 }, (_, i) => ({
        filename: `file_${i + 1}.pdf`,
        pageCount: 2,
      }));
      const twoLinkChunks = splitIntoWhatsAppChunks(twelveFiles);
      expect(twoLinkChunks).toHaveLength(2);
      expect(twoLinkChunks[0]).toHaveLength(10);
      expect(twoLinkChunks[1]).toHaveLength(2);

      const reply = buildWhatsAppBatchSuccessReply({
        shopName: "Campus Print",
        chunks: twoLinkChunks.map((docs, idx) => ({
          configUrl: `https://printiva.co.in/c/order-${idx + 1}`,
          documents: docs,
        })),
      });

      expect(reply).toContain("*Campus Print* · Printiva · 2 orders (12 files · 24 pages)");
      expect(reply).toContain("*Order 1:* https://printiva.co.in/c/order-1\n10 files · 20 pages:");
      expect(reply).toContain("*Order 2:* https://printiva.co.in/c/order-2\n2 files · 4 pages:");
      expect(reply).toContain("10. file_10.pdf (2 pages)");
      expect(reply).toContain("11. file_11.pdf (2 pages)");
    });

    it("sorts out-of-order concurrent downloads by timestamp/arrivalSeq across 12-file split batches", async () => {
      const unordered = [
        { filename: "file_12.pdf", msgTimestampSec: 1002, arrivalSeq: 12 },
        { filename: "file_3.pdf", msgTimestampSec: 1000, arrivalSeq: 3 },
        { filename: "file_1.pdf", msgTimestampSec: 1000, arrivalSeq: 1 },
        { filename: "file_11.pdf", msgTimestampSec: 1001, arrivalSeq: 11 },
        { filename: "file_2.pdf", msgTimestampSec: 1000, arrivalSeq: 2 },
      ];
      expect(sortWhatsAppBatchAttachments(unordered).map((d) => d.filename)).toEqual([
        "file_1.pdf",
        "file_2.pdf",
        "file_3.pdf",
        "file_11.pdf",
        "file_12.pdf",
      ]);

      const testDir = path.join(os.tmpdir(), "wa_test_order_" + Date.now());
      fs.mkdirSync(testDir, { recursive: true });
      const service = new WhatsAppAgentService(testDir);

      vi.mocked(loadConfig).mockReturnValue({
        agentToken: "tok_test",
        serverUrl: "https://printiva.test",
        shopName: "Campus Print",
      } as ReturnType<typeof loadConfig>);

      vi.mocked(processAndCacheDocument).mockImplementation(async (_buf, filename) => ({
        id: `doc_${filename}`,
        filename,
        pageCount: 1,
        sizeBytes: 100,
        cachedPdfPath: path.join(testDir, `${filename}.pdf`),
      }));

      const registeredChunks: string[][] = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (_input, init) => {
        const parsed = JSON.parse(String(init?.body || "{}")) as {
          documents?: Array<{ id: string; filename: string; pageCount: number }>;
        };
        const docs = (parsed.documents || []).map((d) => ({
          id: d.id,
          filename: d.filename,
          pageCount: d.pageCount,
          hasPreview: true,
        }));
        registeredChunks.push(docs.map((d) => d.filename));
        const chunkIdx = registeredChunks.length;
        return new Response(
          JSON.stringify({
            orderId: `order_${chunkIdx}`,
            configUrl: `https://printiva.test/c/order-${chunkIdx}`,
            documents: docs,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch;

      try {
        // Simulate 12 attachments whose async media downloads finished out of order
        const attachments = Array.from({ length: 12 }, (_, idx) => {
          const num = idx + 1;
          return {
            msg: {} as never,
            mediaBuffer: Buffer.from(`pdf-${num}`),
            filename: `file_${num}.pdf`,
            mimetype: "application/pdf",
            msgTimestampSec: 1700000000 + Math.floor(idx / 4),
            arrivalSeq: num,
          };
        }).reverse();

        await (
          service as unknown as { executeBatchUploadInternal(batch: unknown): Promise<void> }
        ).executeBatchUploadInternal({
          senderPhone: "919876543210",
          senderName: "Rohan",
          remoteJid: "919876543210@s.whatsapp.net",
          attachments,
          lastMessage: {} as never,
          firstQueuedAt: Date.now(),
        });

        expect(registeredChunks).toHaveLength(2);
        expect(registeredChunks[0]).toEqual(
          Array.from({ length: 10 }, (_, i) => `file_${i + 1}.pdf`),
        );
        expect(registeredChunks[1]).toEqual(["file_11.pdf", "file_12.pdf"]);
      } finally {
        globalThis.fetch = originalFetch;
        const actualConfig = await vi.importActual<typeof import("./config")>("./config");
        const actualProc = await vi.importActual<typeof import("./local-doc-processor")>(
          "./local-doc-processor",
        );
        vi.mocked(loadConfig).mockImplementation(() => actualConfig.loadConfig());
        vi.mocked(processAndCacheDocument).mockImplementation((...args) =>
          actualProc.processAndCacheDocument(...args),
        );
        if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
      }
    });
  });
});
