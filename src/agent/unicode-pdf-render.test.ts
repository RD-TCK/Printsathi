import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  needsUnicodePdfRenderer,
  renderUnicodeDocxHtmlToPdf,
  renderUnicodeTextToPdf,
} from "./unicode-pdf-render";

describe("unicode-pdf-render", () => {
  it("detects non-Latin Indian scripts while leaving WinAnsi English+Rupee fast path untouched", () => {
    expect(needsUnicodePdfRenderer("Hello world — “Printiva” ₹500 • Page 1")).toBe(false);
    expect(needsUnicodePdfRenderer("नमस्ते भारत — हिंदी दस्तावेज़")).toBe(true);
    expect(needsUnicodePdfRenderer("வணக்கம் தமிழ்")).toBe(true);
    expect(needsUnicodePdfRenderer("हिन्दी-नोट्स.docx")).toBe(true);
  });

  it("renders Hindi Devanagari plain text into a valid multi-line A4 PDF", async () => {
    const longHindi = Array.from({ length: 70 }, (_, idx) => `${idx + 1}. प्रिंटिवा डॉक्यूमेंट परीक्षण — हिंदी अक्षर और मात्राएँ (क्ष, त्र, ज्ञ)`).join("\n");
    const pdfBuf = await renderUnicodeTextToPdf(longHindi, "hindi.txt");

    expect(pdfBuf).not.toBeNull();
    const doc = await PDFDocument.load(pdfBuf!);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(pdfBuf!.length).toBeGreaterThan(8000);
  });

  it("renders mixed English + Hindi DOCX HTML with headings, lists, quotes, and tables", async () => {
    const html = `
      <h1>आवेदन पत्र / Application Form</h1>
      <p>यह दस्तावेज़ प्रिंट करने के लिए तैयार है। Total Amount: ₹150</p>
      <ul>
        <li>नाम: राहुल शर्मा</li>
        <li>विषय: प्रोजेक्ट रिपोर्ट</li>
      </ul>
      <table>
        <tr><th>क्रम</th><th>विवरण</th><th>पृष्ठ</th></tr>
        <tr><td>1</td><td>मुख्य रिपोर्ट</td><td>5</td></tr>
      </table>
      <blockquote>नोट: दोनों तरफ प्रिंट करें।</blockquote>
    `;
    const pdfBuf = await renderUnicodeDocxHtmlToPdf(html, "application.docx");

    expect(pdfBuf).not.toBeNull();
    const doc = await PDFDocument.load(pdfBuf!);
    expect(doc.getPageCount()).toBe(1);
    expect(pdfBuf!.length).toBeGreaterThan(5000);
  });
});
