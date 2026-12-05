import { describe, it, expect } from "vitest";
import { isRealImageDoc, resolveFullscreenPreviewUrl } from "./customer-print-flow";

describe("isRealImageDoc", () => {
  it("strictly returns false for PDFs regardless of flags", () => {
    expect(isRealImageDoc({ filename: "2958565920.pdf" })).toBe(false);
    expect(isRealImageDoc({ filename: "ticket.PDF", isImage: true })).toBe(false);
    expect(isRealImageDoc({ filename: "document.pdf" })).toBe(false);
  });

  it("strictly returns false for Office and text documents", () => {
    expect(isRealImageDoc({ filename: "resume.docx" })).toBe(false);
    expect(isRealImageDoc({ filename: "report.doc" })).toBe(false);
    expect(isRealImageDoc({ filename: "spreadsheet.xlsx" })).toBe(false);
    expect(isRealImageDoc({ filename: "data.xls" })).toBe(false);
    expect(isRealImageDoc({ filename: "slides.pptx" })).toBe(false);
    expect(isRealImageDoc({ filename: "presentation.ppt" })).toBe(false);
    expect(isRealImageDoc({ filename: "notes.txt" })).toBe(false);
    expect(isRealImageDoc({ filename: "info.csv" })).toBe(false);
  });

  it("returns true for actual image formats", () => {
    expect(isRealImageDoc({ filename: "photo.jpg" })).toBe(true);
    expect(isRealImageDoc({ filename: "photo.jpeg" })).toBe(true);
    expect(isRealImageDoc({ filename: "screenshot.png" })).toBe(true);
    expect(isRealImageDoc({ filename: "banner.webp" })).toBe(true);
    expect(isRealImageDoc({ filename: "icon.bmp" })).toBe(true);
    expect(isRealImageDoc({ filename: "image.heic" })).toBe(true);
    expect(isRealImageDoc({ filename: "image.avif" })).toBe(true);
    expect(isRealImageDoc({ filename: "raw_image", isImage: true })).toBe(true);
  });

  it("returns false for null or empty documents", () => {
    expect(isRealImageDoc(null)).toBe(false);
    expect(isRealImageDoc(undefined)).toBe(false);
    expect(isRealImageDoc({ filename: "" })).toBe(false);
  });
});

describe("resolveFullscreenPreviewUrl", () => {
  it("preserves image document blob/data URLs without adding page query params", () => {
    expect(
      resolveFullscreenPreviewUrl({
        documentId: "doc-img",
        previewUrl: "blob:https://printiva.co.in/abc-123",
        pageNum: 1,
        isImage: true,
        orderId: "ord-1",
        accessToken: "tok-1234567890",
      }),
    ).toBe("blob:https://printiva.co.in/abc-123");

    expect(
      resolveFullscreenPreviewUrl({
        documentId: "doc-img",
        previewUrl: "blob:https://printiva.co.in/abc-123",
        pageNum: 2,
        isImage: true,
        orderId: "ord-1",
        accessToken: "tok-1234567890",
      }),
    ).toBe("blob:https://printiva.co.in/abc-123");
  });

  it("preserves the existing first-page preview path for PDFs", () => {
    const firstPageUrl = resolveFullscreenPreviewUrl({
      documentId: "doc-pdf",
      previewUrl: "/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890",
      pageNum: 1,
      isImage: false,
      orderId: "ord-1",
      accessToken: "tok-1234567890",
    });
    expect(firstPageUrl).toBe(
      "/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890&w=1400",
    );
  });

  it("requests the selected page query parameter for PDF pages after the first", () => {
    const page2Url = resolveFullscreenPreviewUrl({
      documentId: "doc-pdf",
      previewUrl: "/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890",
      pageNum: 2,
      isImage: false,
      orderId: "ord-1",
      accessToken: "tok-1234567890",
    });
    expect(page2Url).toBe(
      "/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890&page=2&w=1400",
    );

    const upgradedInlinePdfPage3 = resolveFullscreenPreviewUrl({
      documentId: "doc-pdf",
      previewUrl: "data:image/jpeg;base64,/9j/4AAQ",
      pageNum: 3,
      isImage: false,
      orderId: "ord-1",
      accessToken: "tok-1234567890",
    });
    expect(upgradedInlinePdfPage3).toBe(
      "/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890&page=3&w=1400",
    );
  });

  it("returns empty string for multi-page non-image docs without server preview capability", () => {
    expect(
      resolveFullscreenPreviewUrl({
        documentId: "doc-pdf",
        previewUrl: "blob:https://printiva.co.in/page1-only",
        pageNum: 2,
        isImage: false,
        orderId: null,
        accessToken: null,
      }),
    ).toBe("");
  });

  it("supports main-card width when customer changes startPage in real time", () => {
    expect(
      resolveFullscreenPreviewUrl({
        documentId: "doc-pdf",
        previewUrl: "/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890",
        pageNum: 4,
        isImage: false,
        orderId: "ord-1",
        accessToken: "tok-1234567890",
        width: 800,
      }),
    ).toBe("/api/customer/document-preview?documentId=doc-pdf&orderId=ord-1&token=tok-1234567890&page=4&w=800");
  });
});

