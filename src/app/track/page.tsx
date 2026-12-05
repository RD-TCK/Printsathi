"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  Package,
  Printer,
  QrCode,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { downloadOrPrintGstReceipt } from "@/lib/customer-receipt";

type TrackResult = {
  publicId: string;
  status: string;
  shopName: string;
  shopPublicId?: string | null;
  totalAmount: number;
  totalPages: number;
  colorPages?: number;
  blackAndWhitePages?: number;
  paymentMode?: string;
  tokenNumber?: number | null;
  expiresAt?: string | null;
  isExpired?: boolean;
  createdAt: string;
  paymentStatus: string;
  paymentTxnId?: string | null;
  jobs: Array<{
    id: string;
    status: string;
    failureReason?: string | null;
    pages: number;
    filename?: string | null;
  }>;
};

export default function PublicTrackPage() {
  const [orderId, setOrderId] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<null | { found: false } | TrackResult>(null);
  const [error, setError] = useState<string | null>(null);

  const trackById = useCallback(async (rawQuery: string, opts?: { silent?: boolean }) => {
    const cleanId = rawQuery.trim().replace(/^#+/, "");
    if (!cleanId) return;
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
      setError(null);
      setResult(null);
    }
    try {
      const res = await fetch(`/api/customer/track?id=${encodeURIComponent(cleanId)}`);
      const text = await res.text();
      let data: (TrackResult | { found: false }) & { error?: string };
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`Tracking service error (HTTP ${res.status}). Please try again.`);
      }
      if (!res.ok) throw new Error(data.error || "Could not track order.");
      if (!("found" in data) && !("publicId" in data)) throw new Error("Invalid tracking response.");
      setResult(data);
    } catch (err) {
      if (!silent) {
        let msg = err instanceof Error ? err.message : "Could not track order.";
        if (msg.includes("Unexpected end of JSON input")) {
          msg = "Unable to process tracking response. Please try again.";
        }
        setError(msg);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const paramId = new URLSearchParams(window.location.search).get("id");
    if (paramId && paramId.trim()) {
      const clean = paramId.trim();
      const timer = setTimeout(() => {
        setOrderId(clean);
        void trackById(clean);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [trackById]);

  const trackedPublicId = result && !("found" in result) ? result.publicId : null;
  const trackedStatus = result && !("found" in result) ? result.status : null;
  const trackedJobsDone =
    result && !("found" in result) && result.jobs.length > 0 && result.jobs.every((j) => j.status === "completed");
  const isTerminalTrackState =
    Boolean(trackedJobsDone) ||
    ["completed", "cancelled", "expired", "failed"].includes(trackedStatus || "");

  useEffect(() => {
    if (!trackedPublicId || isTerminalTrackState) return;
    const poll = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void trackById(trackedPublicId, { silent: true });
      }
    };
    const timer = setInterval(poll, 5000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void trackById(trackedPublicId, { silent: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [trackedPublicId, isTerminalTrackState, trackById]);

  async function handleTrack(e: React.FormEvent) {
    e.preventDefault();
    await trackById(orderId);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-6">
          <Link href="/" className="text-xl font-bold tracking-tight text-slate-800">
            Print<span className="text-emerald-600">iva</span>
          </Link>
          <Link
            href="/customer"
            className="text-sm font-semibold text-emerald-600 hover:text-emerald-700 transition-colors"
          >
            Sign in to My Orders →
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-12 space-y-8">
        {/* Hero */}
        <div className="text-center">
          <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-2xl bg-emerald-100">
            <QrCode className="size-8 text-emerald-600" />
          </div>
          <h1 className="text-3xl font-bold text-slate-900">Track Your Print Order</h1>
          <p className="mt-2 text-slate-500">
            Enter your order ID from your receipt or confirmation email to check the status.
          </p>
        </div>

        {/* Search */}
        <form onSubmit={handleTrack} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              id="trackInput"
              type="text"
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              placeholder="Paste your Order ID here…"
              className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder-slate-400 shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <button
            type="submit"
            disabled={loading || !orderId.trim()}
            className="inline-flex h-12 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-colors"
          >
            {loading ? (
              <span className="size-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            ) : (
              <Search className="size-4" />
            )}
            Track
          </button>
        </form>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        )}

        {/* No result */}
        {result && "found" in result && !result.found && (
          <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-slate-200 bg-white py-16 text-center">
            <Package className="size-10 text-slate-300" />
            <p className="mt-4 font-semibold text-slate-600">Order not found</p>
            <p className="mt-1 text-sm text-slate-400">Check the order ID and try again.</p>
          </div>
        )}

        {/* Result */}
        {result && !("found" in result) && <TrackResultCard data={result as TrackResult} />}

        {/* Sign-in CTA */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <p className="font-semibold text-slate-900">Have a Printiva account?</p>
            <p className="text-sm text-slate-500">Sign in to see all your orders in one place with full history.</p>
          </div>
          <Link
            href="/customer"
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            Go to My Orders <ArrowRight className="size-4" />
          </Link>
        </div>
      </main>
    </div>
  );
}

function TrackResultCard({ data }: { data: TrackResult }) {
  const isVerified = data.paymentStatus === "verified" || ["paid", "completed", "partially_printed", "printing"].includes(data.status);
  const isFailedPayment = data.paymentStatus === "failed";
  const isCancelled = data.status === "cancelled";
  const isExpired = Boolean(data.isExpired || data.status === "expired");
  const isCounter = data.paymentMode === "counter";
  const hasFailedJobs = data.jobs.some((j) => j.status === "failed");
  const allDone =
    data.status === "completed" ||
    (data.jobs.length > 0 && data.jobs.every((j) => j.status === "completed"));

  return (
    <div className="space-y-4">
      {/* Token Banner if assigned (Counter or Paid Order) */}
      {data.tokenNumber ? (
        <div className={`rounded-2xl border-2 p-5 shadow-xs ${(isCounter && isExpired) || isCancelled ? "border-slate-300 bg-slate-100 text-slate-800" : "border-emerald-300 bg-emerald-50/80 text-emerald-950"}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className={`text-xs font-bold uppercase tracking-wider ${(isCounter && isExpired) || isCancelled ? "text-slate-600" : "text-emerald-700"}`}>
                {isCounter ? "Pay at Counter Token" : "Pickup Token"}
              </span>
              <p className={`mt-0.5 text-3xl font-black font-mono ${(isCounter && isExpired) || isCancelled ? "text-slate-700" : "text-emerald-800"}`}>
                #{data.tokenNumber}
              </p>
            </div>
            <div className="text-right text-xs">
              <span className="block font-semibold">
                {isCounter ? `Show Token #${data.tokenNumber} at counter` : `Collect printout with Token #${data.tokenNumber}`}
              </span>
              <span className="text-[11px] opacity-80">
                {isCancelled
                  ? "Order Cancelled"
                  : isCounter && isExpired
                    ? "Token Expired (1-hour validity passed)"
                    : isVerified
                      ? isCounter
                        ? "Payment Collected & Approved"
                        : "Paid Online & Queued for Print"
                      : "Awaiting Shopkeeper Approval"}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Big status */}
      <div
        className={`flex items-center gap-4 rounded-2xl border px-6 py-5 ${
          allDone && isVerified
            ? "border-emerald-200 bg-emerald-50"
            : isFailedPayment || isCancelled || hasFailedJobs || isExpired
              ? "border-red-200 bg-red-50"
              : isVerified
                ? "border-blue-200 bg-blue-50"
                : "border-amber-200 bg-amber-50"
        }`}
      >
        {allDone && isVerified ? (
          <CheckCircle2 className="size-8 shrink-0 text-emerald-600" />
        ) : isFailedPayment || isCancelled || hasFailedJobs || isExpired ? (
          <XCircle className="size-8 shrink-0 text-red-600" />
        ) : isVerified ? (
          <Printer className="size-8 shrink-0 text-blue-600" />
        ) : (
          <Clock className="size-8 shrink-0 text-amber-600" />
        )}
        <div>
          <p className="text-lg font-bold text-slate-900">
            {allDone && isVerified
              ? "Your documents have been printed!"
              : isCancelled
                ? "This order was cancelled"
                : isExpired
                  ? "This counter token has expired"
                  : hasFailedJobs
                    ? "Printing issue reported — contact the counter"
                    : isFailedPayment
                      ? "Payment was not completed"
                      : isVerified
                        ? "Printing in progress…"
                        : isCounter
                          ? "Waiting for shopkeeper at counter"
                          : "Awaiting payment confirmation"}
          </p>
          <p className="text-sm text-slate-500">
            Order #{data.publicId} · {data.shopName}
            {data.tokenNumber ? ` · Token #${data.tokenNumber}` : ""}
          </p>
        </div>
      </div>

      {/* Details */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            { label: "Amount", value: `₹${data.totalAmount.toFixed(2)}` },
            { label: "Pages", value: String(data.totalPages) },
            {
              label: "Payment",
              value: isVerified
                ? isCounter
                  ? "Paid at Counter ✓"
                  : "Verified ✓"
                : isFailedPayment
                  ? "Failed"
                  : isCounter
                    ? "Pay at Counter"
                    : "Pending",
              highlight: isVerified ? "text-emerald-700" : isFailedPayment || isCancelled ? "text-red-700" : "text-amber-700",
            },
            { label: "Date", value: new Date(data.createdAt).toLocaleDateString("en-IN", { dateStyle: "medium" }) },
          ].map(({ label, value, highlight }) => (
            <div key={label}>
              <p className="text-xs text-slate-400">{label}</p>
              <p className={`mt-0.5 font-bold text-slate-900 ${highlight ?? ""}`}>{value}</p>
            </div>
          ))}
        </div>

        {isVerified && data.paymentTxnId && (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            <ShieldCheck className="size-3.5 shrink-0" />
            <span className="font-medium">Razorpay transaction: {data.paymentTxnId}</span>
          </div>
        )}

        {data.jobs.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Print jobs</p>
            <div className="space-y-2">
              {data.jobs.map((job) => (
                <div
                  key={job.id}
                  className={`rounded-lg border p-3 text-sm ${
                    job.status === "failed" || job.failureReason
                      ? "border-red-200 bg-red-50/50"
                      : "border-slate-100 bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <FileText
                      className={`size-4 shrink-0 ${job.status === "failed" ? "text-red-500" : "text-slate-400"}`}
                    />
                    <span className="flex-1 truncate text-slate-700 font-medium">
                      {job.filename || `Job #${job.id.slice(0, 8).toUpperCase()}`}
                    </span>
                    <span className="text-xs text-slate-400 shrink-0">{job.pages}p</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold shrink-0 ${
                        job.status === "completed"
                          ? "bg-emerald-100 text-emerald-700"
                          : job.status === "failed"
                            ? "bg-red-100 text-red-700"
                            : isVerified
                              ? "bg-blue-100 text-blue-700"
                              : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {job.status === "completed"
                        ? "✓ Printed"
                        : job.status === "failed"
                          ? "Failed"
                          : isVerified
                            ? "Printing…"
                            : "Queued"}
                    </span>
                  </div>
                  {job.failureReason && (
                    <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-800">
                      <span className="font-bold">Reason:</span> {job.failureReason}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-3">
          {!allDone && !isCancelled && !isExpired && data.status !== "failed" ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
              Live updates every 5s
            </span>
          ) : (
            <span className="text-[11px] text-slate-400">Printiva Digital Order Record</span>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadOrPrintGstReceipt({
                  publicOrderId: data.publicId,
                  shopName: data.shopName,
                  createdAt: data.createdAt,
                  paymentMode: data.paymentMode || "online",
                  tokenNumber: data.tokenNumber,
                  paymentTxnId: data.paymentTxnId,
                  paymentStatus: data.paymentStatus,
                  totalAmount: data.totalAmount,
                  totalPages: data.totalPages,
                  colorPages: data.colorPages,
                  blackAndWhitePages: data.blackAndWhitePages,
                  documents: data.jobs.map((j) => ({
                    filename: j.filename || `Print Job #${j.id.slice(0, 8)}`,
                    pageCount: j.pages,
                  })),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
            >
              <FileText className="size-3.5 text-emerald-600" />
              <span>GST Receipt</span>
            </button>
            {data.shopPublicId && (
              <Link
                href={`/shop/${encodeURIComponent(data.shopPublicId)}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
              >
                <Printer className="size-3.5" />
                <span>Print Again at Shop</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
