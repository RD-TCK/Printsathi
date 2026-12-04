"use client";

import { useState } from "react";
import { RotateCcw, LoaderCircle } from "lucide-react";

type Props = {
  orderId?: string | null;
  publicOrderId?: string | null;
  accessToken?: string | null;
  label?: string;
  className?: string;
  onError?: (msg: string) => void;
};

export function ReprintOrderButton({
  orderId,
  publicOrderId,
  accessToken,
  label = "1-Click Reprint",
  className,
  onError,
}: Props) {
  const [loading, setLoading] = useState(false);

  const handleReprint = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const res = await fetch("/api/customer/reprint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: orderId || undefined,
          publicOrderId: publicOrderId || undefined,
          accessToken: accessToken || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { redirectUrl?: string; error?: string };
      if (!res.ok || !data.redirectUrl) {
        const msg = data.error || "Could not prepare reprint order.";
        if (onError) onError(msg);
        else if (typeof window !== "undefined") window.alert(msg);
        return;
      }
      window.location.href = data.redirectUrl;
    } catch {
      const msg = "Network error while preparing reprint.";
      if (onError) onError(msg);
      else if (typeof window !== "undefined") window.alert(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      disabled={loading}
      onClick={() => void handleReprint()}
      className={
        className ||
        "inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 hover:border-emerald-300 transition active:scale-95 disabled:opacity-50 cursor-pointer"
      }
    >
      {loading ? <LoaderCircle className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
      <span>{loading ? "Preparing..." : label}</span>
    </button>
  );
}
