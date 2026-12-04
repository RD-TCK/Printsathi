export const CUSTOMER_PHONE_STORAGE_KEY = "printiva_customer_phone_v1";

export function sanitizeCustomerPhone(raw?: string | null): string {
  if (!raw) return "";
  return String(raw).replace(/[^\d+\-\s()]/g, "").trim().slice(0, 20);
}

export function getStoredCustomerPhone(): string {
  if (typeof window === "undefined") return "";
  try {
    return sanitizeCustomerPhone(localStorage.getItem(CUSTOMER_PHONE_STORAGE_KEY));
  } catch {
    return "";
  }
}

export function saveStoredCustomerPhone(phone: string): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeCustomerPhone(phone);
    if (clean) {
      localStorage.setItem(CUSTOMER_PHONE_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(CUSTOMER_PHONE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export type GstReceiptInput = {
  publicOrderId: string;
  shopName: string;
  shopAddress?: string | null;
  shopPhone?: string | null;
  createdAt?: string | null;
  paymentMode: string;
  tokenNumber?: number | null;
  paymentTxnId?: string | null;
  paymentStatus?: string | null;
  customerPhone?: string | null;
  totalAmount: number;
  subtotal?: number | null;
  platformFee?: number | null;
  totalPages: number;
  colorPages?: number | null;
  blackAndWhitePages?: number | null;
  documents: Array<{ filename: string; pageCount?: number }>;
};

function escHtml(v: string): string {
  return String(v || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildGstReceiptHtml(input: GstReceiptInput): string {
  const dateText = new Date(input.createdAt || Date.now()).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const total = Number(input.totalAmount || 0);
  const fee = Number(input.platformFee || 0);
  const printSubtotal =
    typeof input.subtotal === "number" && input.subtotal >= 0 ? input.subtotal : Math.max(0, total - fee);
  // Extract embedded 18% GST component on convenience fee (informative breakdown for Indian GST records)
  const feeTaxable = fee > 0 ? +(fee / 1.18).toFixed(2) : 0;
  const feeCgst = fee > 0 ? +((fee - feeTaxable) / 2).toFixed(2) : 0;
  const feeSgst = fee > 0 ? +(fee - feeTaxable - feeCgst).toFixed(2) : 0;

  const docsRows =
    input.documents.length > 0
      ? input.documents
          .map(
            (doc, idx) =>
              `<tr><td>${idx + 1}</td><td>${escHtml(doc.filename)}</td><td style="text-align:right;">${
                doc.pageCount ? `${doc.pageCount} pg` : "-"
              }</td></tr>`,
          )
          .join("")
      : `<tr><td>1</td><td>Print Job (${input.totalPages} pages)</td><td style="text-align:right;">${input.totalPages} pg</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Printiva Receipt #${escHtml(input.publicOrderId)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #f8fafc; }
    .sheet { max-width: 680px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 14px; padding: 28px; box-shadow: 0 8px 24px rgba(15,23,42,0.06); }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 18px; gap: 16px; }
    .brand { font-size: 20px; font-weight: 800; color: #064e3b; margin: 0; }
    .sub { font-size: 12px; color: #475569; margin: 4px 0 0; }
    .badge { display: inline-block; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 24px; margin-bottom: 18px; font-size: 12.5px; }
    .lbl { color: #64748b; font-size: 11px; text-transform: uppercase; font-weight: 700; letter-spacing: 0.04em; }
    .val { font-weight: 700; margin-top: 2px; word-break: break-word; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 12.5px; }
    th { text-align: left; border-bottom: 1.5px solid #e2e8f0; padding: 8px 6px; font-size: 11px; color: #475569; text-transform: uppercase; }
    td { border-bottom: 1px solid #f1f5f9; padding: 8px 6px; }
    .totals { margin-top: 14px; border-top: 1.5px solid #cbd5e1; padding-top: 12px; font-size: 13px; }
    .trow { display: flex; justify-content: space-between; padding: 3px 0; }
    .grand { font-size: 17px; font-weight: 900; color: #064e3b; border-top: 1px dashed #94a3b8; margin-top: 8px; padding-top: 8px; }
    .foot { margin-top: 22px; font-size: 11px; color: #64748b; text-align: center; border-top: 1px solid #f1f5f9; padding-top: 12px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; box-shadow: none; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="hdr">
      <div>
        <h1 class="brand">${escHtml(input.shopName)}</h1>
        ${input.shopAddress ? `<p class="sub">${escHtml(input.shopAddress)}</p>` : ""}
        ${input.shopPhone ? `<p class="sub">Phone: ${escHtml(input.shopPhone)}</p>` : ""}
        <p class="sub">Powered by Printiva Cloud Print</p>
      </div>
      <div style="text-align:right;">
        <span class="badge">Print Order Receipt</span>
        <p class="sub" style="margin-top:8px;">Date: <b>${escHtml(dateText)} IST</b></p>
      </div>
    </div>

    <div class="grid">
      <div><div class="lbl">Order Reference</div><div class="val">#${escHtml(input.publicOrderId)}</div></div>
      <div><div class="lbl">Payment Mode</div><div class="val">${escHtml(input.paymentMode === "counter" ? "Pay at Counter" : "Online (Razorpay)")}${input.tokenNumber ? ` &bull; Token #${input.tokenNumber}` : ""}</div></div>
      ${input.paymentTxnId ? `<div><div class="lbl">Transaction ID</div><div class="val">${escHtml(input.paymentTxnId)}</div></div>` : ""}
      ${input.customerPhone ? `<div><div class="lbl">Customer Phone</div><div class="val">${escHtml(input.customerPhone)}</div></div>` : ""}
      <div><div class="lbl">Print Summary</div><div class="val">${input.totalPages} Pages (${input.blackAndWhitePages ?? 0} B&amp;W, ${input.colorPages ?? 0} Color)</div></div>
      <div><div class="lbl">Payment Status</div><div class="val">${escHtml(input.paymentStatus || (input.paymentMode === "counter" ? "Pay at Counter" : "Verified"))}</div></div>
    </div>

    <table>
      <thead><tr><th>#</th><th>Document</th><th style="text-align:right;">Pages</th></tr></thead>
      <tbody>${docsRows}</tbody>
    </table>

    <div class="totals">
      <div class="trow"><span>Print Job Subtotal</span><span>&#8377;${printSubtotal.toFixed(2)}</span></div>
      ${
        fee > 0
          ? `<div class="trow"><span>Platform Convenience Fee (Incl. 18% GST)</span><span>&#8377;${fee.toFixed(2)}</span></div>
             <div class="trow" style="font-size:11.5px; color:#64748b;"><span>Fee Breakdown (Taxable &#8377;${feeTaxable.toFixed(2)} + CGST 9% &#8377;${feeCgst.toFixed(2)} + SGST 9% &#8377;${feeSgst.toFixed(2)})</span><span>SAC 998599</span></div>`
          : ""
      }
      <div class="trow grand"><span>Total Amount</span><span>&#8377;${total.toFixed(2)}</span></div>
    </div>

    <div class="no-print" style="margin-top:18px; text-align:center;">
      <button onclick="window.print()" style="background:#059669; color:#fff; border:none; border-radius:8px; padding:10px 18px; font-weight:700; cursor:pointer;">Print / Save as PDF</button>
    </div>

    <div class="foot">Computer-generated Printiva order receipt. Thank you for printing with us!</div>
  </div>
</body>
</html>`;
}

export function downloadOrPrintGstReceipt(input: GstReceiptInput): void {
  if (typeof window === "undefined") return;
  const html = buildGstReceiptHtml(input);
  const popup = window.open("", "_blank", "width=760,height=860");
  if (popup) {
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    popup.focus();
    return;
  }
  // Fallback download if popup blocked
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Printiva-Receipt-${input.publicOrderId}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
