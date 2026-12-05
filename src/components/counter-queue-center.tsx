"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Ticket,
  Printer,
  XCircle,
  Clock3,
  Search,
  CheckCircle2,
  LoaderCircle,
  BellRing,
  RotateCw,
  Layers,
  Trash2,
  FileText,
  AlertTriangle,
  Pencil,
  Plus,
} from "lucide-react";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type QueueItem = {
  id: string;
  publicId: string;
  tokenNumber: number | null;
  paymentMode?: "counter" | "online";
  status: string;
  totalAmount: number;
  totalPages: number;
  colorPages: number;
  blackAndWhitePages: number;
  sideMode?: "single_sided" | "double_sided";
  duplexStep?: "none" | "odd" | "odd_printed" | "even" | "completed";
  oddPagesCount?: number;
  evenPagesCount?: number;
  copiesSummary?: string;
  expiresAt: string | null;
  remainingSeconds: number;
  isExpired: boolean;
  createdAt: string;
  documents: Array<{
    id: string;
    filename: string;
    pageCount: number;
  }>;
  jobs: Array<{
    id: string;
    documentId?: string;
    status: string;
    failureReason?: string | null;
    totalPages: number;
    duplexStep?: string;
    printerName?: string | null;
    pages?: Array<{
      startPage: number;
      endPage: number;
      copies: number;
      sideMode: "single_sided" | "double_sided";
      colorMode: "black_and_white" | "color";
      paperSize: "a4" | "a3" | "letter" | "legal";
    }>;
  }>;
};

type EditableRange = {
  startPage: number;
  endPage: number;
  colorMode: "black_and_white" | "color";
  paperSize: "a4" | "a3" | "letter" | "legal";
  sideMode: "single_sided" | "double_sided";
  copies: number;
};

type EditConfigState = {
  orderId: string;
  tokenLabel: string;
  saving: boolean;
  previewLoading: boolean;
  error: string | null;
  preview: {
    totalAmount: number;
    totalPages: number;
    colorPages: number;
    blackAndWhitePages: number;
  };
  docs: Array<{
    documentId: string;
    filename: string;
    pageCount: number;
    locked: boolean;
    ranges: EditableRange[];
  }>;
};

export function CounterQueueCenter({ shopName }: { shopName: string }) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [dismissedPopups, setDismissedPopups] = useState<Set<string>>(new Set());
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [selectedTokenItem, setSelectedTokenItem] = useState<QueueItem | null>(null);
  const [editConfigState, setEditConfigState] = useState<EditConfigState | null>(null);
  const editPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Audio chime notification for new requests
  const prevCountRef = useRef<number>(0);

  // Helper to determine whether a queue item has expired
  const isItemExpired = useCallback((item: QueueItem): boolean => {
    if (
      item.paymentMode === "online" ||
      item.status === "paid" ||
      item.status === "completed" ||
      item.status === "cancelled" ||
      item.status === "partially_printed"
    ) {
      return false;
    }
    if (item.isExpired || item.status === "expired") {
      return true;
    }
    if (item.remainingSeconds <= 0) {
      return true;
    }
    if (item.expiresAt) {
      return new Date(item.expiresAt).getTime() <= Date.now();
    }
    return false;
  }, []);

  const fetchQueue = useCallback(async () => {
    try {
      const res = await fetch("/api/shop/counter-queue", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const items: QueueItem[] = data.queue || [];

      // Check if a new active counter request arrived
      const activePending = items.filter(
        (i) => (!i.paymentMode || i.paymentMode === "counter") && i.status === "awaiting_payment" && !isItemExpired(i),
      );
      if (activePending.length > prevCountRef.current && prevCountRef.current > 0) {
        try {
          const ctx = new (
            window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
          )();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.type = "sine";
          osc.frequency.setValueAtTime(587.33, ctx.currentTime);
          osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
          gain.gain.setValueAtTime(0.15, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
          osc.start();
          osc.stop(ctx.currentTime + 0.4);
        } catch {
          // Audio not permitted
        }
      }
      prevCountRef.current = activePending.length;
      setQueue(items);
    } catch {
      // Fetch error fallback
    } finally {
      setLoading(false);
    }
  }, [isItemExpired]);

  // Real-time 1-second countdown ticker to decrement remainingSeconds and dynamically expire items
  useEffect(() => {
    const timer = setInterval(() => {
      setQueue((prevQueue) => {
        let changed = false;
        const now = Date.now();
        const updated = prevQueue.map((item) => {
          if (
            item.status === "paid" ||
            item.status === "completed" ||
            item.status === "cancelled" ||
            item.status === "partially_printed"
          ) {
            return item;
          }
          const expiryMs = item.expiresAt ? new Date(item.expiresAt).getTime() : 0;
          const currentRemaining = expiryMs
            ? Math.max(0, Math.floor((expiryMs - now) / 1000))
            : Math.max(0, item.remainingSeconds - 1);
          const expired = item.isExpired || currentRemaining <= 0 || (expiryMs > 0 && expiryMs <= now);
          if (currentRemaining !== item.remainingSeconds || expired !== item.isExpired) {
            changed = true;
            return {
              ...item,
              remainingSeconds: currentRemaining,
              isExpired: expired,
              status: expired && item.status === "awaiting_payment" ? "expired" : item.status,
            };
          }
          return item;
        });
        return changed ? updated : prevQueue;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const doFetch = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void fetchQueue();
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchQueue();
    const timer = setInterval(doFetch, 15000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void fetchQueue();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [fetchQueue]);

  // Handle Approve & Print (Single-sided or Duplex Step)
  const handleApprovePrint = async (orderId: string, duplexStep?: "odd" | "even" | "all") => {
    setActionLoading(`${orderId}-${duplexStep || "all"}`);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/shop/counter-order/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, duplexStep }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Approval failed");

      setStatusMessage({
        text: data.message || "Print request submitted.",
        type: "success",
      });

      // Signal local desktop agent to claim and print instantly
      try {
        fetch("http://127.0.0.1:4321/api/trigger-poll", {
          method: "POST",
          mode: "cors",
        }).catch(() => {});
      } catch {
        // Desktop agent port fallback
      }

      await fetchQueue();
      // Fast refresh bursts so the queue center reflects claiming/printing in real time
      setTimeout(() => void fetchQueue(), 1500);
      setTimeout(() => void fetchQueue(), 3500);
    } catch (err) {
      setStatusMessage({ text: err instanceof Error ? err.message : "Could not approve order", type: "error" });
    } finally {
      setActionLoading(null);
    }
  };

  // Handle Cancel Order
  const handleCancelOrder = async (orderId: string) => {
    if (!confirm("Are you sure you want to cancel this print request?")) return;
    setActionLoading(orderId);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/shop/counter-order/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      if (!res.ok) throw new Error("Cancel failed");
      setStatusMessage({ text: "Print request cancelled.", type: "success" });
      await fetchQueue();
    } catch {
      setStatusMessage({ text: "Could not cancel request.", type: "error" });
    } finally {
      setActionLoading(null);
    }
  };

  // Handle Discard Misprint / Customer Rejection
  const handleDiscardOrder = async (orderId: string, tokenNumber?: number | null, amount?: number) => {
    const tokenDisplay = tokenNumber != null ? `Token #${tokenNumber}` : `this print request`;
    const amountDisplay = amount != null ? ` (₹${amount.toFixed(2)})` : "";
    if (
      !confirm(
        `Discard ${tokenDisplay}${amountDisplay} as a customer-rejected misprint?\n\nThis will mark the job as discarded and completely exclude it from your shop's revenue and analytics calculation.`,
      )
    ) {
      return;
    }

    setActionLoading(`discard-${orderId}`);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/shop/discard-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          reason: "Customer rejected misprint (Discarded by shop owner)",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Discard failed");
      setStatusMessage({
        text: `${tokenDisplay} discarded. Excluded from shop revenue & analytics calculation.`,
        type: "success",
      });
      await fetchQueue();
    } catch (err) {
      setStatusMessage({
        text: err instanceof Error ? err.message : "Could not discard print request.",
        type: "error",
      });
    } finally {
      setActionLoading(null);
    }
  };

  // Handle Mark Order Printed (Fallback when physical pages are already out)
  const handleMarkOrderCompleted = async (orderId: string) => {
    setActionLoading(`complete-${orderId}`);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/shop/complete-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, status: "completed" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to mark order completed");
      setStatusMessage({ text: "Print request marked as completed.", type: "success" });
      await fetchQueue();
    } catch (err) {
      setStatusMessage({ text: err instanceof Error ? err.message : "Could not complete print request.", type: "error" });
    } finally {
      setActionLoading(null);
    }
  };

  // Dismiss popup
  const handleDismissPopup = (orderId: string) => {
    setDismissedPopups((prev) => new Set([...prev, orderId]));
  };

  const canEditCounterConfig = useCallback(
    (item: QueueItem): boolean => {
      if (item.paymentMode && item.paymentMode !== "counter") return false;
      if (!item.documents.length || isItemExpired(item) || item.status === "cancelled" || item.status === "completed") {
        return false;
      }
      const allCompleted = item.jobs.length > 0 && item.jobs.every((j) => j.status === "completed");
      if (allCompleted) return false;
      const busyOrOddDone = item.jobs.some(
        (j) =>
          ["claimed", "printing", "print_submitted"].includes(j.status) ||
          j.duplexStep === "odd_printed" ||
          j.duplexStep === "even",
      );
      if (busyOrOddDone) return false;
      return item.status === "awaiting_payment" || item.jobs.some((j) => j.status === "failed");
    },
    [isItemExpired],
  );

  const runCounterConfigUpdate = useCallback(
    async (state: EditConfigState, previewOnly: boolean) => {
      const editableDocs = state.docs
        .filter((d) => !d.locked)
        .map((d) => ({
          documentId: d.documentId,
          ranges: d.ranges,
        }));
      if (editableDocs.length === 0) return;

      try {
        const res = await fetch("/api/shop/counter-order/configure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: state.orderId,
            previewOnly,
            documents: editableDocs,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          error?: string;
          totalAmount?: number;
          totalPages?: number;
          colorPages?: number;
          blackAndWhitePages?: number;
        };

        if (!res.ok || !data.success) {
          setEditConfigState((prev) =>
            prev && prev.orderId === state.orderId
              ? {
                  ...prev,
                  previewLoading: false,
                  saving: false,
                  error: data.error || "Could not update configuration.",
                }
              : prev,
          );
          return;
        }

        if (previewOnly) {
          setEditConfigState((prev) =>
            prev && prev.orderId === state.orderId
              ? {
                  ...prev,
                  previewLoading: false,
                  error: null,
                  preview: {
                    totalAmount: Number(data.totalAmount ?? prev.preview.totalAmount),
                    totalPages: Number(data.totalPages ?? prev.preview.totalPages),
                    colorPages: Number(data.colorPages ?? prev.preview.colorPages),
                    blackAndWhitePages: Number(data.blackAndWhitePages ?? prev.preview.blackAndWhitePages),
                  },
                }
              : prev,
          );
          return;
        }

        setEditConfigState(null);
        setStatusMessage({
          text: `Updated Token ${state.tokenLabel} settings (₹${Number(data.totalAmount ?? state.preview.totalAmount).toFixed(2)}).`,
          type: "success",
        });
        await fetchQueue();
      } catch (err) {
        setEditConfigState((prev) =>
          prev && prev.orderId === state.orderId
            ? {
                ...prev,
                previewLoading: false,
                saving: false,
                error: err instanceof Error ? err.message : "Network error updating configuration.",
              }
            : prev,
        );
      }
    },
    [fetchQueue],
  );

  const openEditConfigModal = useCallback(
    (item: QueueItem) => {
      if (!canEditCounterConfig(item)) return;
      if (editPreviewTimerRef.current) clearTimeout(editPreviewTimerRef.current);
      setSelectedTokenItem(null);
      setEditConfigState({
        orderId: item.id,
        tokenLabel: `#${item.tokenNumber ?? item.publicId.slice(0, 4)}`,
        saving: false,
        previewLoading: false,
        error: null,
        preview: {
          totalAmount: Number(item.totalAmount || 0),
          totalPages: Number(item.totalPages || 0),
          colorPages: Number(item.colorPages || 0),
          blackAndWhitePages: Number(item.blackAndWhitePages || 0),
        },
        docs: item.documents.map((doc, idx) => {
          const matchedJob = item.jobs.find((j) => j.documentId === doc.id) || item.jobs[idx] || null;
          const pageCount = Math.max(1, doc.pageCount || 1);
          const locked = Boolean(matchedJob && matchedJob.status === "completed");
          const rawPages =
            matchedJob && Array.isArray(matchedJob.pages) && matchedJob.pages.length > 0
              ? matchedJob.pages
              : [
                  {
                    startPage: 1,
                    endPage: pageCount,
                    colorMode:
                      item.colorPages > 0 && item.blackAndWhitePages === 0
                        ? ("color" as const)
                        : ("black_and_white" as const),
                    paperSize: "a4" as const,
                    sideMode: item.sideMode === "double_sided" ? ("double_sided" as const) : ("single_sided" as const),
                    copies: 1,
                  },
                ];
          return {
            documentId: doc.id,
            filename: doc.filename,
            pageCount,
            locked,
            ranges: rawPages.map((pg) => {
              const s = Math.max(1, Math.min(pageCount, Number(pg.startPage || 1)));
              const e = Math.max(s, Math.min(pageCount, Number(pg.endPage || pageCount)));
              return {
                startPage: s,
                endPage: e,
                colorMode: pg.colorMode === "color" ? "color" : "black_and_white",
                paperSize:
                  pg.paperSize === "a3" || pg.paperSize === "letter" || pg.paperSize === "legal" ? pg.paperSize : "a4",
                sideMode: pg.sideMode === "double_sided" ? "double_sided" : "single_sided",
                copies: Math.max(1, Math.min(100, Number(pg.copies || 1))),
              };
            }),
          };
        }),
      });
    },
    [canEditCounterConfig],
  );

  const schedulePreviewForState = useCallback(
    (nextState: EditConfigState) => {
      if (editPreviewTimerRef.current) clearTimeout(editPreviewTimerRef.current);
      editPreviewTimerRef.current = setTimeout(() => {
        void runCounterConfigUpdate(nextState, true);
      }, 220);
    },
    [runCounterConfigUpdate],
  );

  // Filter active pending orders that need immediate attention and are not dismissed
  const activePendingOrders = queue.filter(
    (item) => (item.status === "awaiting_payment" || (item.sideMode === "double_sided" && item.status === "partially_printed")) && !isItemExpired(item),
  );
  const popupOrders = activePendingOrders.filter((item) => !dismissedPopups.has(item.id));

  // Search filter for the sequential queue
  const filteredQueue = queue.filter((item) => {
    if (!searchQuery.trim()) return true;
    const cleanQuery = searchQuery.replace(/^#/, "").trim().toLowerCase();
    const tokenStr = item.tokenNumber != null ? String(item.tokenNumber) : "";
    const publicIdStr = item.publicId.toLowerCase();
    return (
      tokenStr === cleanQuery ||
      tokenStr.includes(cleanQuery) ||
      publicIdStr.startsWith(cleanQuery) ||
      item.documents.some((d) => d.filename.toLowerCase().includes(cleanQuery))
    );
  });

  return (
    <div className="space-y-6">
      {/* 1. REAL-TIME POPUP CARD FOR NEW INCOMING REQUESTS */}
      {popupOrders.length > 0 ? (
        <div className="space-y-3">
          {popupOrders.slice(0, 2).map((item) => {
            const totalSecs = Math.max(0, item.remainingSeconds);
            const minutesLeft = Math.floor(totalSecs / 60);
            const secondsLeft = totalSecs % 60;
            const timeLabel = minutesLeft > 0 ? `${minutesLeft}m` : `${secondsLeft}s`;
            const isDouble = item.sideMode === "double_sided";
            // isOddDone: front side has been physically printed and job is awaiting back-side print
            const isOddDone = isDouble && (item.duplexStep === "odd_printed" || item.status === "partially_printed");
            const totalSheets = isDouble ? Math.ceil(item.totalPages / 2) : item.totalPages;

            return (
              <div
                key={`popup-${item.id}`}
                className={cn(
                  "relative overflow-hidden rounded-3xl border-2 p-5 shadow-2xl animate-in slide-in-from-top-4 duration-300",
                  isOddDone
                    ? "border-amber-500 bg-amber-50/40 shadow-amber-950/15"
                    : "border-emerald-500 bg-white shadow-emerald-950/15",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div
                      className={cn(
                        "flex size-16 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg",
                        isOddDone ? "bg-amber-600 shadow-amber-700/20" : "bg-emerald-600 shadow-emerald-700/20",
                      )}
                    >
                      {isOddDone ? (
                        <RotateCw className="size-8 animate-spin text-white" />
                      ) : (
                        <BellRing className="size-8 animate-bounce" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "text-xs font-extrabold uppercase tracking-wider px-3 py-0.5 rounded-full",
                            isOddDone
                              ? "text-amber-900 bg-amber-200/80 border border-amber-300"
                              : "text-emerald-800 bg-emerald-100 border border-emerald-200",
                          )}
                        >
                          {isOddDone ? "Step 2: Flip & Print Back Side" : "New Counter Request"}
                        </span>
                        <span className="text-xs text-muted flex items-center gap-1 font-mono">
                          <Clock3 className="size-3.5 text-emerald-600" />
                          Valid {timeLabel}
                        </span>
                        {isDouble && (
                          <span className="text-xs font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                            <Layers className="size-3" /> Double-Sided (Duplex)
                          </span>
                        )}
                      </div>

                      {/* Prominent Token Number */}
                      <div className="mt-1.5 flex items-baseline gap-3">
                        <span className="text-3xl sm:text-4xl font-black text-emerald-800 font-mono tracking-tight">
                          Token #{item.tokenNumber ?? item.publicId.slice(0, 6)}
                        </span>
                        <span className="text-xl font-extrabold text-slate-900 font-mono">
                          · ₹{item.totalAmount.toFixed(2)}
                        </span>
                      </div>

                      {/* Total pages and side details */}
                      <p className="mt-1 text-sm font-bold text-slate-900 inline-flex items-center gap-1.5 flex-wrap">
                        <FileText className="size-4 text-slate-500 shrink-0" />
                        <span>
                          {item.totalPages} Pages ({totalSheets} Sheets) · {item.blackAndWhitePages} B&amp;W,{" "}
                          {item.colorPages} Color
                        </span>
                      </p>

                      {item.copiesSummary && (
                        <p className="mt-1 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5">
                          <Layers className="size-3.5 text-emerald-700 shrink-0" />
                          <span>{item.copiesSummary}</span>
                        </p>
                      )}

                      {/* Turn page prompt banner when odd pages are already printed */}
                      {isDouble && isOddDone && (
                        <div className="mt-2 rounded-xl bg-amber-100/90 border border-amber-300 p-2.5 text-xs font-bold text-amber-950 flex items-center gap-2">
                          <RotateCw className="size-4 shrink-0 text-amber-700" />
                          <span>
                            Front side printed ({item.oddPagesCount ?? Math.ceil(item.totalPages / 2)} sheets).{" "}
                            <b>Turn/flip sheets &amp; reload in tray</b>, then click Print Back Side.
                          </span>
                        </div>
                      )}

                      <p className="mt-1 text-xs text-muted">{item.documents.map((d) => d.filename).join(", ")}</p>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2.5 self-center sm:self-auto">
                    {isDouble ? (
                      !isOddDone ? (
                        <button
                          type="button"
                          disabled={actionLoading === `${item.id}-odd`}
                          className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-b from-emerald-500 via-emerald-600 to-emerald-700 px-5 py-3 text-sm font-black uppercase tracking-wider text-white shadow-[0_4px_0_0_#064e3b,0_10px_20px_rgba(5,150,105,0.35)] border-t border-emerald-300/40 hover:from-emerald-400 hover:to-emerald-600 active:translate-y-[3px] active:shadow-[0_1px_0_0_#064e3b] disabled:opacity-50 transition-all cursor-pointer select-none"
                          onClick={() => handleApprovePrint(item.id, "odd")}
                        >
                          {actionLoading === `${item.id}-odd` ? (
                            <LoaderCircle className="size-5 shrink-0 animate-spin" />
                          ) : (
                            <Printer className="size-5 shrink-0 drop-shadow-xs" />
                          )}
                          <span>{actionLoading === `${item.id}-odd` ? "Processing..." : "Print Front (Odd)"}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={actionLoading === `${item.id}-even`}
                          className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-b from-amber-500 via-amber-600 to-amber-700 px-5 py-3 text-sm font-black uppercase tracking-wider text-white shadow-[0_4px_0_0_#78350f,0_10px_20px_rgba(217,119,6,0.4)] border-t border-amber-300/40 hover:from-amber-400 hover:to-amber-600 active:translate-y-[3px] active:shadow-[0_1px_0_0_#78350f] disabled:opacity-50 transition-all cursor-pointer select-none animate-pulse"
                          onClick={() => handleApprovePrint(item.id, "even")}
                        >
                          {actionLoading === `${item.id}-even` ? (
                            <LoaderCircle className="size-5 shrink-0 animate-spin" />
                          ) : (
                            <RotateCw className="size-5 shrink-0 drop-shadow-xs" />
                          )}
                          <span>{actionLoading === `${item.id}-even` ? "Processing..." : "Print Next Side"}</span>
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled={actionLoading === `${item.id}-all`}
                        className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-b from-emerald-500 via-emerald-600 to-emerald-700 px-6 py-3 text-sm font-black uppercase tracking-wider text-white shadow-[0_4px_0_0_#064e3b,0_10px_20px_rgba(5,150,105,0.35)] border-t border-emerald-300/40 hover:from-emerald-400 hover:to-emerald-600 active:translate-y-[3px] active:shadow-[0_1px_0_0_#064e3b] disabled:opacity-50 transition-all cursor-pointer select-none"
                        onClick={() => handleApprovePrint(item.id, "all")}
                      >
                        {actionLoading === `${item.id}-all` ? (
                          <LoaderCircle className="size-5 shrink-0 animate-spin" />
                        ) : (
                          <Printer className="size-5 shrink-0 drop-shadow-xs" />
                        )}
                        <span>{actionLoading === `${item.id}-all` ? "Processing..." : "Print Document"}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDismissPopup(item.id)}
                      className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-b from-slate-100 to-slate-200 border border-slate-300 px-4 py-3 text-xs font-bold text-slate-700 shadow-[0_3px_0_0_#94a3b8] hover:bg-slate-200 active:translate-y-[2px] active:shadow-none transition-all cursor-pointer select-none"
                      title="Keep this request in queue and attend to it later"
                    >
                      Keep in Queue
                    </button>

                    <button
                      type="button"
                      className="inline-flex items-center justify-center rounded-xl bg-gradient-to-b from-rose-50 to-rose-100 border border-rose-200 p-3 text-rose-600 shadow-[0_3px_0_0_#fda4af] hover:bg-rose-100 hover:text-rose-700 active:translate-y-[2px] active:shadow-none transition-all cursor-pointer select-none"
                      title="Cancel print request"
                      onClick={() => handleCancelOrder(item.id)}
                    >
                      <XCircle className="size-5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {statusMessage && (
        <div
          className={cn(
            "rounded-2xl border px-4 py-3 text-sm flex items-center justify-between shadow-xs",
            statusMessage.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950 font-medium"
              : "border-red-200 bg-red-50 text-red-950",
          )}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
            ) : (
              <XCircle className="size-4 text-red-600 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button type="button" onClick={() => setStatusMessage(null)} className="text-xs font-bold underline ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* 2. SEQUENTIAL QUEUE CENTER */}
      <Card className="border-brand-200 shadow-md rounded-3xl overflow-hidden">
        <CardHeader className="border-b border-line bg-gradient-to-r from-slate-50 via-white to-slate-50 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-2xl bg-brand-700 text-white shadow-md shadow-brand-900/20">
                <Ticket className="size-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-brand-950">Counter Print Queue</h2>
                  <Badge tone="neutral" className="text-[10px] font-mono uppercase">
                    {shopName}
                  </Badge>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                    <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    2s Live
                  </span>
                </div>
                <p className="text-xs text-muted">
                  Showing today&apos;s requests (resets daily at midnight IST). 1-hour validity per token.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Badge tone={activePendingOrders.length > 0 ? "warning" : "neutral"} className="px-3 py-1 font-bold">
                {activePendingOrders.length} Waiting at Counter
              </Badge>

              {/* Quick Search by Token Number */}
              <div className="relative w-44 sm:w-56">
                <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  placeholder="Enter token # (e.g. 5)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-xl border border-line bg-white py-1.5 pl-8 pr-3 text-xs font-semibold text-brand-950 focus:border-brand-600 focus:outline-none shadow-xs"
                />
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-muted">
              <LoaderCircle className="size-6 animate-spin mr-2 text-brand-600" />
              Loading counter queue...
            </div>
          ) : filteredQueue.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted">
              <Ticket className="size-10 mx-auto mb-2 text-slate-300" />
              {searchQuery
                ? `No counter orders matching token #${searchQuery}.`
                : "No counter requests queued for today."}
            </div>
          ) : (
            <div className="divide-y divide-line/60 max-h-[600px] overflow-y-auto pr-1">
              {filteredQueue.map((item) => {
                const isCompleted =
                  item.status === "completed" ||
                  (Array.isArray(item.jobs) &&
                    item.jobs.length > 0 &&
                    item.jobs.every((j) => j.status === "completed"));
                const isPrinting =
                  !isCompleted &&
                  (item.status === "paid" || item.status === "printing" || item.status === "partially_printed") &&
                  Array.isArray(item.jobs) &&
                  item.jobs.some((j) => j.status === "print_submitted");
                const isProcessing =
                  !isCompleted &&
                  !isPrinting &&
                  (item.status === "paid" ||
                    item.status === "printing" ||
                    (!item.sideMode?.includes("double") && item.status === "partially_printed") ||
                    item.status === "awaiting_payment") &&
                  (actionLoading?.startsWith(item.id) ||
                    (Array.isArray(item.jobs) &&
                      item.jobs.some((j) => j.status === "queued" || j.status === "claimed")));
                const isPaid = isCompleted;
                const isCancelled = item.status === "cancelled";
                const isPartiallyPrinted = item.status === "partially_printed";
                const isDouble = item.sideMode === "double_sided";
                const isExpired = !isCompleted && !isPrinting && !isProcessing && !isPartiallyPrinted && item.status !== "paid" && !isCancelled && isItemExpired(item);
                // isOddDone: front side has been physically printed and job is awaiting back-side print
                const isOddDone = isDouble && (item.duplexStep === "odd_printed" || item.status === "partially_printed");
                const totalSheets = isDouble ? Math.ceil(item.totalPages / 2) : item.totalPages;
                const oddPages = item.oddPagesCount ?? Math.ceil(item.totalPages / 2);
                const evenPages = item.evenPagesCount ?? Math.floor(item.totalPages / 2);

                const totalSecs = Math.max(0, item.remainingSeconds);
                const minutesLeft = Math.floor(totalSecs / 60);
                const secondsLeft = totalSecs % 60;
                const timeRemainingLabel = minutesLeft > 0 ? `${minutesLeft}m left` : `${secondsLeft}s left`;

                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex flex-col gap-3 p-4 sm:p-5 transition hover:bg-brand-50/40",
                      isOddDone
                        ? "bg-amber-50/40 border-l-4 border-l-amber-500"
                        : item.status === "awaiting_payment" && !isExpired
                          ? "bg-white border-l-4 border-l-emerald-500"
                          : "bg-slate-50/60 opacity-85",
                    )}
                  >
                    {/* Top Bar: Token Number, Badges, and Amount */}
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      {/* Left: Enhanced Token Number Badge */}
                      <div className="flex items-center gap-3.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedTokenItem(item)}
                          title="Click to inspect printer & documents for this token"
                          className={cn(
                            "flex flex-col items-center justify-center min-w-[3.75rem] px-2 py-1.5 shrink-0 rounded-2xl font-mono text-xl font-black shadow-md cursor-pointer transition-transform hover:scale-105",
                            isCompleted
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                              : isPrinting
                                ? "bg-amber-500 text-white shadow-amber-600/30 ring-2 ring-amber-300 animate-pulse"
                                : isProcessing || item.status === "paid"
                                  ? "bg-blue-600 text-white shadow-blue-700/25 ring-2 ring-blue-300"
                                  : isOddDone
                                    ? "bg-amber-500 text-white shadow-amber-600/30 ring-2 ring-amber-300"
                                    : isExpired
                                      ? "bg-slate-200 text-slate-500"
                                      : "bg-emerald-600 text-white shadow-emerald-700/25 ring-2 ring-emerald-300",
                          )}
                        >
                          <span>#{item.tokenNumber ?? item.publicId.slice(0, 4)}</span>
                          {(() => {
                            const pNames = Array.from(
                              new Set(item.jobs.map((j) => j.printerName).filter((n): n is string => Boolean(n))),
                            );
                            if (pNames.length === 0) return null;
                            return (
                              <span className="mt-0.5 max-w-[92px] truncate rounded bg-white/90 px-1 py-0.5 text-[9px] font-bold text-slate-800">
                                {pNames.length === 1 ? pNames[0] : `${pNames[0]} +${pNames.length - 1}`}
                              </span>
                            );
                          })()}
                        </button>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedTokenItem(item)}
                              title="Click to see exact printer assignment & documents"
                              className="text-base font-extrabold text-slate-900 tracking-tight hover:text-emerald-700 hover:underline underline-offset-2 cursor-pointer text-left"
                            >
                              Token #{item.tokenNumber ?? item.publicId.slice(0, 8)}
                            </button>

                            {item.paymentMode === "online" ? (
                              <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-800">
                                Paid Online
                              </span>
                            ) : null}

                            {(() => {
                              const pNames = Array.from(
                                new Set(item.jobs.map((j) => j.printerName).filter((n): n is string => Boolean(n))),
                              );
                              if (pNames.length > 0) {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTokenItem(item)}
                                    className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                                  >
                                    <Printer className="size-3 shrink-0" />
                                    <span className="max-w-[200px] truncate">{pNames.join(", ")}</span>
                                  </button>
                                );
                              }
                              return (
                                <button
                                  type="button"
                                  onClick={() => setSelectedTokenItem(item)}
                                  className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 border border-slate-200 hover:bg-slate-200 cursor-pointer"
                                >
                                  <Printer className="size-3 shrink-0" />
                                  <span>Auto Printer &middot; Info</span>
                                </button>
                              );
                            })()}

                            <Badge
                              tone={
                                isCompleted
                                  ? "success"
                                  : isPrinting
                                    ? "warning"
                                    : isProcessing || item.status === "paid"
                                      ? "neutral"
                                      : isOddDone
                                        ? "warning"
                                        : isExpired
                                          ? "danger"
                                          : isCancelled
                                            ? "danger"
                                            : "warning"
                              }
                            >
                              {isCompleted
                                ? "PRINTED"
                                : isPrinting
                                  ? "PRINTING PAGES..."
                                  : isProcessing || item.status === "paid"
                                    ? "DISPATCHING TO PRINTER..."
                                    : isOddDone
                                      ? "ODD PAGES PRINTED · RELOAD TRAY"
                                      : isExpired
                                        ? "EXPIRED (1 HR)"
                                        : isCancelled
                                          ? "DISCARDED (MISPRINT)"
                                          : "WAITING AT COUNTER"}
                            </Badge>

                            {isDouble && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700 border border-indigo-200">
                                <Layers className="size-3" /> Double-Sided
                              </span>
                            )}

                            {!isPaid && !isProcessing && !isPrinting && !isExpired && !isCancelled && !isOddDone && totalSecs > 0 ? (
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded border",
                                  minutesLeft < 5
                                    ? "text-amber-800 bg-amber-50 border-amber-200"
                                    : "text-emerald-800 bg-emerald-50 border-emerald-200",
                                )}
                              >
                                <Clock3 className="size-3" /> {timeRemainingLabel}
                              </span>
                            ) : null}
                          </div>

                          {/* Pages breakdown */}
                          <p className="mt-0.5 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 flex-wrap">
                            <FileText className="size-3 text-slate-500 shrink-0" />
                            <span>
                              {item.totalPages} Pages{" "}
                              {isDouble ? `(${totalSheets} Sheets: ${oddPages} Front, ${evenPages} Back)` : ""} ·{" "}
                              {item.blackAndWhitePages} B&amp;W, {item.colorPages} Color
                            </span>
                            <span className="text-slate-900 font-extrabold font-mono ml-1">
                              · ₹{item.totalAmount.toFixed(2)}
                            </span>
                          </p>

                          {item.copiesSummary && (
                            <p className="mt-0.5 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1">
                              <Layers className="size-3 text-emerald-700 shrink-0" />
                              <span>{item.copiesSummary}</span>
                            </p>
                          )}

                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted truncate max-w-lg">
                            {item.documents.map((d, i) => (
                              <span key={d.id} className="truncate">
                                {d.filename} ({d.pageCount}p){i < item.documents.length - 1 ? " · " : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Right: Actions inside Token Bar */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!isPaid && !isProcessing && !isPrinting && item.status !== "paid" && !isCancelled && !isExpired && (isDouble || !isPartiallyPrinted) ? (
                          <>
                            {isDouble ? (
                              !isOddDone ? (
                                <button
                                  type="button"
                                  disabled={actionLoading === `${item.id}-odd`}
                                  className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-b from-emerald-500 via-emerald-600 to-emerald-700 px-3 py-1.5 text-xs font-black uppercase tracking-wide text-white shadow-[0_2.5px_0_0_#064e3b,0_4px_8px_rgba(5,150,105,0.25)] border-t border-emerald-300/40 hover:from-emerald-400 hover:to-emerald-600 active:translate-y-[2px] active:shadow-[0_1px_0_0_#064e3b] disabled:opacity-50 transition-all cursor-pointer select-none"
                                  onClick={() => handleApprovePrint(item.id, "odd")}
                                >
                                  {actionLoading === `${item.id}-odd` ? (
                                    <LoaderCircle className="size-3.5 animate-spin" />
                                  ) : (
                                    <Printer className="size-3.5 shrink-0 drop-shadow-xs" />
                                  )}
                                  <span>
                                    {actionLoading === `${item.id}-odd`
                                      ? "Processing..."
                                      : `Print Front (Odd: ${oddPages}p)`}
                                  </span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={actionLoading === `${item.id}-even`}
                                  className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-b from-amber-500 via-amber-600 to-amber-700 px-3 py-1.5 text-xs font-black uppercase tracking-wide text-white shadow-[0_2.5px_0_0_#78350f,0_4px_8px_rgba(217,119,6,0.3)] border-t border-amber-300/40 hover:from-amber-400 hover:to-amber-600 active:translate-y-[2px] active:shadow-[0_1px_0_0_#78350f] disabled:opacity-50 transition-all cursor-pointer select-none animate-pulse"
                                  onClick={() => handleApprovePrint(item.id, "even")}
                                >
                                  {actionLoading === `${item.id}-even` ? (
                                    <LoaderCircle className="size-3.5 animate-spin" />
                                  ) : (
                                    <RotateCw className="size-3.5 shrink-0 drop-shadow-xs" />
                                  )}
                                  <span>
                                    {actionLoading === `${item.id}-even`
                                      ? "Processing..."
                                      : `Print Next Side (${evenPages}p)`}
                                  </span>
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                disabled={actionLoading === `${item.id}-all`}
                                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-b from-emerald-500 via-emerald-600 to-emerald-700 px-3 py-1.5 text-xs font-black uppercase tracking-wide text-white shadow-[0_2.5px_0_0_#064e3b,0_4px_8px_rgba(5,150,105,0.25)] border-t border-emerald-300/40 hover:from-emerald-400 hover:to-emerald-600 active:translate-y-[2px] active:shadow-[0_1px_0_0_#064e3b] disabled:opacity-50 transition-all cursor-pointer select-none"
                                onClick={() => handleApprovePrint(item.id, "all")}
                              >
                                {actionLoading === `${item.id}-all` ? (
                                  <LoaderCircle className="size-3.5 animate-spin" />
                                ) : (
                                  <Printer className="size-3.5 shrink-0 drop-shadow-xs" />
                                )}
                                <span>{actionLoading === `${item.id}-all` ? "Processing..." : "Print Document"}</span>
                              </button>
                            )}

                            {canEditCounterConfig(item) ? (
                              <button
                                type="button"
                                className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 border border-slate-300 shadow-[0_2px_0_0_#cbd5e1] hover:bg-slate-50 active:translate-y-[1px] active:shadow-none transition-all cursor-pointer select-none"
                                onClick={() => openEditConfigModal(item)}
                                title="Edit document print settings (Color/B&W, Sides, Copies, Paper Size)"
                              >
                                <Pencil className="size-3 text-slate-600" />
                                <span>Edit Config</span>
                              </button>
                            ) : null}

                            <button
                              type="button"
                              disabled={actionLoading === item.id}
                              className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-b from-slate-100 via-slate-200 to-slate-300 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 border border-slate-300 shadow-[0_2px_0_0_#94a3b8] hover:from-slate-50 hover:to-slate-200 active:translate-y-[1px] active:shadow-none transition-all cursor-pointer select-none"
                              onClick={() => handleCancelOrder(item.id)}
                            >
                              <XCircle className="size-3 text-slate-500" />
                              <span>Cancel</span>
                            </button>
                          </>
                        ) : !isDouble && isPartiallyPrinted && !isProcessing && !isPrinting ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-bold text-amber-800 shadow-2xs">
                              <AlertTriangle className="size-3 text-amber-600 shrink-0" />
                              <span>Partially Printed</span>
                            </span>
                            <button
                              type="button"
                              disabled={actionLoading === `${item.id}-all`}
                              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-gradient-to-b from-slate-100 via-slate-200 to-slate-300 px-3 py-1.5 text-xs font-bold text-slate-800 border border-slate-300 shadow-[0_2px_0_0_#94a3b8] hover:from-slate-50 hover:to-slate-200 active:translate-y-[1px] active:shadow-none transition-all cursor-pointer select-none"
                              onClick={() => handleApprovePrint(item.id, "all")}
                            >
                              <Printer className="size-3.5 shrink-0" />
                              <span>Re-Print</span>
                            </button>
                          </div>
                        ) : isCompleted ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-800 shadow-2xs">
                              <CheckCircle2 className="size-3.5 text-emerald-600" /> Printed
                            </span>
                            <button
                              type="button"
                              disabled={actionLoading === `discard-${item.id}`}
                              className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-b from-rose-500 via-rose-600 to-rose-700 px-2.5 py-1.5 text-[11px] font-black uppercase tracking-wider text-white shadow-[0_2.5px_0_0_#881337,0_4px_8px_rgba(225,29,72,0.25)] border-t border-rose-300/40 hover:from-rose-400 hover:to-rose-600 active:translate-y-[2px] active:shadow-[0_1px_0_0_#881337] disabled:opacity-50 transition-all cursor-pointer select-none"
                              onClick={() => handleDiscardOrder(item.id, item.tokenNumber, item.totalAmount)}
                              title="Customer rejected print or defective misprint. Excludes amount from revenue."
                            >
                              <Trash2 className="size-3 shrink-0 drop-shadow-xs" />
                              <span>Discard Misprint</span>
                            </button>
                          </div>
                        ) : isPrinting ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-300 px-2.5 py-1 text-[11px] font-bold text-amber-900 shadow-2xs animate-pulse">
                              <Printer className="size-3.5 text-amber-700 animate-bounce" /> Printing Pages...
                            </span>
                            <button
                              type="button"
                              disabled={actionLoading === `complete-${item.id}`}
                              className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-b from-emerald-500 via-emerald-600 to-emerald-700 px-2.5 py-1 text-[11px] font-black uppercase tracking-wider text-white shadow-[0_2.5px_0_0_#064e3b,0_4px_8px_rgba(5,150,105,0.25)] border-t border-emerald-300/40 hover:from-emerald-400 hover:to-emerald-600 active:translate-y-[2px] active:shadow-[0_1px_0_0_#064e3b] disabled:opacity-50 transition-all cursor-pointer select-none"
                              onClick={() => handleMarkOrderCompleted(item.id)}
                              title="Click to mark as completed if physical pages are already out"
                            >
                              <CheckCircle2 className="size-3 shrink-0 drop-shadow-xs" />
                              <span>Mark Printed</span>
                            </button>
                          </div>
                        ) : isProcessing || item.status === "paid" ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1 text-[11px] font-bold text-blue-800 shadow-2xs">
                              <LoaderCircle className="size-3.5 text-blue-600 animate-spin" /> Dispatching to Printer...
                            </span>
                            {canEditCounterConfig(item) ? (
                              <button
                                type="button"
                                className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 border border-slate-300 hover:bg-slate-50 transition-all cursor-pointer select-none"
                                onClick={() => openEditConfigModal(item)}
                              >
                                <Pencil className="size-3" />
                                <span>Edit Config</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              disabled={actionLoading === `${item.id}-all`}
                              className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-b from-blue-600 to-blue-700 px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs hover:from-blue-500 hover:to-blue-600 active:translate-y-[1px] disabled:opacity-50 transition-all cursor-pointer select-none"
                              onClick={() => handleApprovePrint(item.id, isDouble ? "odd" : "all")}
                              title="Click to re-send print command if agent or spooler was busy"
                            >
                              <RotateCw className="size-3 shrink-0" />
                              <span>Retry Print</span>
                            </button>
                            <button
                              type="button"
                              disabled={actionLoading === item.id}
                              className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-gradient-to-b from-slate-100 to-slate-200 px-2 py-1 text-[11px] font-bold text-slate-700 border border-slate-300 hover:bg-slate-50 transition-all cursor-pointer select-none"
                              onClick={() => handleCancelOrder(item.id)}
                            >
                              <XCircle className="size-3 text-slate-500" />
                              <span>Cancel</span>
                            </button>
                          </div>
                        ) : isCancelled ? (
                          <div className="flex flex-col items-end text-right">
                            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-extrabold text-rose-700">
                              <Trash2 className="size-3 text-rose-500" /> Discarded Misprint
                            </span>
                            <span className="mt-0.5 text-[9px] text-rose-600 font-semibold">
                              Excluded from revenue (₹0.00 counted)
                            </span>
                          </div>
                        ) : isExpired ? (
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1 text-[11px] font-bold text-rose-700">
                              <Clock3 className="size-3 text-rose-500" /> Token Expired (1 hr)
                            </span>
                            <button
                              type="button"
                              disabled={actionLoading === item.id}
                              className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-600 border border-slate-300 transition-all cursor-pointer select-none"
                              onClick={() => handleCancelOrder(item.id)}
                              title="Dismiss / Cancel expired token"
                            >
                              <XCircle className="size-3 text-slate-500" />
                              <span>Dismiss</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted italic">Cancelled</span>
                        )}
                      </div>
                    </div>

                    {/* Step-by-Step Duplex Instruction Banner inside Token Bar */}
                    {isDouble && isOddDone && (
                      <div className="rounded-2xl border-2 border-dashed border-amber-400 bg-gradient-to-r from-amber-50 to-orange-50/70 p-3 text-amber-950 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <RotateCw className="size-4 shrink-0 text-amber-700" />
                          <span>
                            <b>Step 1 Complete:</b> {oddPages} Odd Pages printed on Front.{" "}
                            <b>Turn/flip sheets &amp; reload them in the printer tray</b>, then click{" "}
                            <b>Print Next Side ({evenPages}p)</b>.
                          </span>
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          className="bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0 shadow-sm"
                          loading={actionLoading === `${item.id}-even`}
                          onClick={() => handleApprovePrint(item.id, "even")}
                        >
                          <Printer className="size-3.5" />
                          Print Next Side
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {selectedTokenItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => setSelectedTokenItem(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="rounded-lg bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 font-mono text-base font-black text-emerald-900">
                  Token #{selectedTokenItem.tokenNumber ?? selectedTokenItem.publicId.slice(0, 4)}
                </span>
                <span className="text-xs font-bold text-slate-600">
                  {selectedTokenItem.totalPages} pages · ₹{selectedTokenItem.totalAmount.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {canEditCounterConfig(selectedTokenItem) ? (
                  <button
                    type="button"
                    onClick={() => openEditConfigModal(selectedTokenItem)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Pencil className="size-3" /> Edit Config
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSelectedTokenItem(null)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {(() => {
                const printers = Array.from(
                  new Set(
                    selectedTokenItem.jobs.map((j) => j.printerName).filter((n): n is string => Boolean(n)),
                  ),
                );
                return (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                      Assigned Printer(s)
                    </p>
                    {printers.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {printers.map((pn) => (
                          <span
                            key={pn}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1 text-xs font-extrabold text-slate-900"
                          >
                            <Printer className="size-3.5 text-emerald-700" />
                            {pn}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs font-medium text-emerald-900">
                        Not dispatched yet — the desktop agent will automatically route B&amp;W pages to B&amp;W printers
                        and Color pages to Color printers when printing starts.
                      </p>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Documents ({selectedTokenItem.documents.length})
                </p>
                {selectedTokenItem.documents.map((doc, idx) => {
                  const matchedJobs = selectedTokenItem.jobs.filter((j) => j.documentId === doc.id);
                  const docPrinters = Array.from(
                    new Set(
                      (matchedJobs.length > 0 ? matchedJobs : [selectedTokenItem.jobs[idx]].filter(Boolean))
                        .map((j) => j?.printerName)
                        .filter((n): n is string => Boolean(n)),
                    ),
                  );
                  return (
                    <div key={doc.id} className="rounded-xl border border-slate-200 bg-white p-3">
                      <div className="text-sm font-bold text-slate-900 break-words">
                        {idx + 1}. {doc.filename}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{doc.pageCount} page(s)</div>
                      <div className="mt-2">
                        {docPrinters.length > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-900">
                            <Printer className="size-3" /> {docPrinters.join(", ")}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-500">
                            Waiting for printer dispatch
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {editConfigState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
          onClick={() => setEditConfigState(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <Pencil className="size-4 text-emerald-700" />
                <span className="text-sm font-extrabold text-slate-900">Edit Counter Order Settings</span>
                <span className="rounded-lg bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 font-mono text-sm font-black text-emerald-900">
                  Token {editConfigState.tokenLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditConfigState(null)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="p-5 space-y-3 max-h-[65vh] overflow-y-auto">
              {editConfigState.error ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
                  {editConfigState.error}
                </div>
              ) : null}

              {editConfigState.docs.map((doc, docIdx) => (
                <div
                  key={doc.documentId}
                  className={cn(
                    "rounded-xl border p-3.5",
                    doc.locked ? "border-slate-200 bg-slate-50" : "border-slate-300 bg-white",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 break-words">
                        {docIdx + 1}. {doc.filename}{" "}
                        <span className="text-xs font-medium text-slate-500">({doc.pageCount} pages)</span>
                      </p>
                      {doc.locked ? (
                        <p className="text-[11px] font-bold text-emerald-700">Already printed — locked</p>
                      ) : null}
                    </div>
                    {!doc.locked ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditConfigState((prev) => {
                            if (!prev) return prev;
                            const docs = prev.docs.map((d, i) => {
                              if (i !== docIdx) return d;
                              const lastEnd = d.ranges.reduce((m, r) => Math.max(m, r.endPage), 0);
                              return {
                                ...d,
                                ranges: [
                                  ...d.ranges,
                                  {
                                    startPage: Math.min(d.pageCount, lastEnd + 1),
                                    endPage: d.pageCount,
                                    colorMode: "black_and_white" as const,
                                    paperSize: "a4" as const,
                                    sideMode: "single_sided" as const,
                                    copies: 1,
                                  },
                                ],
                              };
                            });
                            const nextState = { ...prev, docs, previewLoading: true, error: null };
                            schedulePreviewForState(nextState);
                            return nextState;
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 shrink-0 cursor-pointer"
                      >
                        <Plus className="size-3" /> Split Range
                      </button>
                    ) : null}
                  </div>

                  {!doc.locked && (
                    <div className="mt-2.5 space-y-2">
                      {doc.ranges.map((range, rIdx) => {
                        const patchRange = (patch: Partial<EditableRange>) => {
                          setEditConfigState((prev) => {
                            if (!prev) return prev;
                            const docs = prev.docs.map((d, i) => {
                              if (i !== docIdx) return d;
                              return {
                                ...d,
                                ranges: d.ranges.map((rg, j) => (j === rIdx ? { ...rg, ...patch } : rg)),
                              };
                            });
                            const nextState = { ...prev, docs, previewLoading: true, error: null };
                            schedulePreviewForState(nextState);
                            return nextState;
                          });
                        };

                        return (
                          <div
                            key={rIdx}
                            className="grid grid-cols-2 sm:grid-cols-6 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 items-end"
                          >
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Color</label>
                              <select
                                value={range.colorMode}
                                onChange={(e) =>
                                  patchRange({ colorMode: e.target.value === "color" ? "color" : "black_and_white" })
                                }
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                              >
                                <option value="black_and_white">B&amp;W</option>
                                <option value="color">Color</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Sides</label>
                              <select
                                value={range.sideMode}
                                onChange={(e) =>
                                  patchRange({
                                    sideMode: e.target.value === "double_sided" ? "double_sided" : "single_sided",
                                  })
                                }
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                              >
                                <option value="single_sided">Single</option>
                                <option value="double_sided">Double</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Paper</label>
                              <select
                                value={range.paperSize}
                                onChange={(e) =>
                                  patchRange({
                                    paperSize: e.target.value as EditableRange["paperSize"],
                                  })
                                }
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                              >
                                <option value="a4">A4</option>
                                <option value="a3">A3</option>
                                <option value="letter">Letter</option>
                                <option value="legal">Legal</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">From</label>
                              <input
                                type="number"
                                min={1}
                                max={doc.pageCount}
                                value={range.startPage}
                                onChange={(e) => {
                                  const s = Math.max(1, Math.min(doc.pageCount, parseInt(e.target.value, 10) || 1));
                                  patchRange({ startPage: s, endPage: Math.max(s, range.endPage) });
                                }}
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">
                                To (/{doc.pageCount})
                              </label>
                              <input
                                type="number"
                                min={range.startPage}
                                max={doc.pageCount}
                                value={range.endPage}
                                onChange={(e) => {
                                  const end = Math.max(
                                    range.startPage,
                                    Math.min(doc.pageCount, parseInt(e.target.value, 10) || doc.pageCount),
                                  );
                                  patchRange({ endPage: end });
                                }}
                                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                              />
                            </div>
                            <div className="flex items-end gap-1.5">
                              <div className="flex-1">
                                <label className="block text-[10px] font-bold text-slate-500 mb-1">Copies</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={range.copies}
                                  onChange={(e) =>
                                    patchRange({
                                      copies: Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 1)),
                                    })
                                  }
                                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                                />
                              </div>
                              {doc.ranges.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditConfigState((prev) => {
                                      if (!prev) return prev;
                                      const docs = prev.docs.map((d, i) =>
                                        i !== docIdx
                                          ? d
                                          : { ...d, ranges: d.ranges.filter((_, j) => j !== rIdx) },
                                      );
                                      const nextState = { ...prev, docs, previewLoading: true, error: null };
                                      schedulePreviewForState(nextState);
                                      return nextState;
                                    });
                                  }}
                                  className="rounded-md border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Remove range"
                                >
                                  ✕
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
              <div className="text-xs font-bold text-slate-700">
                {editConfigState.previewLoading ? (
                  <span className="text-slate-500">Calculating updated price...</span>
                ) : (
                  <span>
                    New Total:{" "}
                    <span className="font-mono text-base font-black text-emerald-700">
                      ₹{editConfigState.preview.totalAmount.toFixed(2)}
                    </span>{" "}
                    <span className="text-slate-500 font-medium">
                      ({editConfigState.preview.totalPages}p: {editConfigState.preview.blackAndWhitePages} B&amp;W,{" "}
                      {editConfigState.preview.colorPages} Color)
                    </span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setEditConfigState(null)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={editConfigState.saving}
                  onClick={() => {
                    if (editPreviewTimerRef.current) clearTimeout(editPreviewTimerRef.current);
                    setEditConfigState((prev) => (prev ? { ...prev, saving: true, error: null } : prev));
                    void runCounterConfigUpdate(editConfigState, false);
                  }}
                >
                  Save Changes
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
