"use client";

import { useMemo, useState, useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  FileUp,
  FileText,
  FilePlus,
  LoaderCircle,
  Plus,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ZoomIn,
  Camera,
  Ticket,
  Clock3,
  Store,
  Crop,
  Eye,
  Info,
  History,
  Copy,
  Check,
  X,
  ExternalLink,
  LayoutGrid,
  Palette,
  Layers,
  Zap,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import dynamic from "next/dynamic";
import type { PublicShop, PublicPricingRule } from "@/lib/shops/public-lookup";
import { type PrintRange, validateRanges } from "@/lib/customer-print";
import Link from "next/link";
import { calculatePricing, type PricingRule } from "@/lib/pricing-engine";
import { ReprintOrderButton } from "@/components/reprint-order-button";
import { downloadOrPrintGstReceipt } from "@/lib/customer-receipt";
import type { LayoutTemplate } from "@/components/multi-image-page-modal";

const ImageCropperModal = dynamic(() => import("@/components/image-cropper-modal").then((m) => m.ImageCropperModal), {
  ssr: false,
});

const MultiImagePageModal = dynamic(
  () => import("@/components/multi-image-page-modal").then((m) => m.MultiImagePageModal),
  { ssr: false },
);

const PrintPreviewStep = dynamic(() => import("@/components/print-preview-step").then((m) => m.PrintPreviewStep), {
  ssr: false,
});

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PrinterLoader } from "@/components/ui/printer-loader";
import { cn } from "@/lib/utils";

export type CustomerDocument = {
  id: string;
  filename: string;
  pageCount: number;
  sizeBytes: number;
  ranges: PrintRange[];
  isImage?: boolean;
  isCombinedSheet?: boolean;
  originalFile?: File;
  previewUrl?: string;
  croppedImageUrl?: string;
};

export function isRealImageDoc(d?: { filename?: string; isImage?: boolean } | null): boolean {
  if (!d || !d.filename) return false;
  const name = d.filename.toLowerCase();
  // PDF, Office docs, and text files can NEVER be treated as images
  if (/\.(pdf|docx?|xlsx?|pptx?|txt|csv|rtf|odt|ods|odp)$/i.test(name)) {
    return false;
  }
  return Boolean(d.isImage || /\.(png|jpg|jpeg|webp|gif|bmp|tif|tiff|heic|heif|avif)$/i.test(name));
}

type Props = {
  shop: PublicShop;
  identifier: string;
  initialPricingRules?: PublicPricingRule[];
  initialOrderId?: string | null;
  initialAccessToken?: string | null;
  initialDraftOrder?: {
    orderId: string;
    orderPublicId: string;
    accessToken: string;
    status?: string;
    isAlreadySubmitted?: boolean;
    tokenNumber?: number | null;
    totalAmount?: number;
    totalPages?: number;
    colorPages?: number;
    blackAndWhitePages?: number;
    expiresAt?: string | null;
    paymentMode?: string | null;
    documents: Array<{
      id: string;
      filename: string;
      pageCount: number;
      sizeBytes?: number;
    }>;
  } | null;
};
export type TokenDetails = {
  tokenNumber: number;
  publicOrderId: string;
  totalAmount: number;
  totalPages: number;
  colorPages: number;
  blackAndWhitePages: number;
  expiresAt: string;
};

export type StoredToken = {
  tokenNumber: number;
  publicOrderId: string;
  orderId?: string;
  accessToken?: string;
  shopIdentifier: string;
  shopName: string;
  totalAmount: number;
  totalPages: number;
  colorPages: number;
  blackAndWhitePages: number;
  createdAt: string;
  expiresAt: string;
  documentNames: string[];
};

export const TOKENS_STORAGE_KEY = "printsathi_customer_tokens_v1";

export function subscribeToTokens(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener("printsathi_tokens_changed", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("printsathi_tokens_changed", callback);
  };
}

export function getTokensSnapshot(): string {
  if (typeof window === "undefined") return "[]";
  return localStorage.getItem(TOKENS_STORAGE_KEY) || "[]";
}

export function getServerSnapshot(): string {
  return "[]";
}

export function saveTokenToStorage(token: StoredToken) {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(TOKENS_STORAGE_KEY);
    const existing: StoredToken[] = raw ? JSON.parse(raw) : [];
    const filtered = Array.isArray(existing) ? existing.filter((t) => t.publicOrderId !== token.publicOrderId) : [];
    const updated = [token, ...filtered].slice(0, 30);
    localStorage.setItem(TOKENS_STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event("printsathi_tokens_changed"));
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}

export function removeTokenFromStorage(publicOrderId: string) {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(TOKENS_STORAGE_KEY);
    const existing: StoredToken[] = raw ? JSON.parse(raw) : [];
    const updated = Array.isArray(existing) ? existing.filter((t) => t.publicOrderId !== publicOrderId) : [];
    localStorage.setItem(TOKENS_STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event("printsathi_tokens_changed"));
  } catch {
    // Ignore
  }
}

export function clearAllStoredTokens() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(TOKENS_STORAGE_KEY);
    window.dispatchEvent(new Event("printsathi_tokens_changed"));
  } catch {
    // Ignore
  }
}

export type Estimate = {
  total: number;
  subtotal?: number;
  platformFee?: number;
  currency: string;
  totalPages: number;
  colorPages: number;
  blackAndWhitePages: number;
};

async function safeFetchJson<T = unknown>(
  response: Response,
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const text = await response.text();
    if (!text || text.trim().length === 0) {
      return {
        ok: response.ok,
        status: response.status,
        error: response.ok
          ? undefined
          : `Server returned an empty response (HTTP ${response.status}). Please try again.`,
      };
    }
    try {
      const data = JSON.parse(text);
      let errorMsg = data?.error || data?.message;
      if (typeof errorMsg === "string" && errorMsg.includes("Unexpected end of JSON input")) {
        errorMsg = "Server response error. Please try again.";
      }
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          data,
          error: errorMsg || `Server error (HTTP ${response.status}). Please try again.`,
        };
      }
      return { ok: true, status: response.status, data };
    } catch {
      return {
        ok: false,
        status: response.status,
        error: `Server response error (HTTP ${response.status}). Please try uploading again.`,
      };
    }
  } catch {
    return {
      ok: false,
      status: response.status,
      error: `Network error (HTTP ${response.status}). Please try again.`,
    };
  }
}

async function optimizeImageForUpload(file: File): Promise<File> {
  const isImage = file.type.startsWith("image/") || /\.(png|jpg|jpeg|webp|bmp|tif|tiff)$/i.test(file.name);
  // Only optimize raster images larger than 3.5MB to maximize upload speed without unnecessary processing
  if (!isImage || file.size <= 3.5 * 1024 * 1024) {
    return file;
  }

  try {
    let width = 0;
    let height = 0;
    let source: ImageBitmap | HTMLImageElement;

    if (typeof createImageBitmap === "function") {
      try {
        source = await createImageBitmap(file);
        width = source.width;
        height = source.height;
      } catch {
        // Fallback to Image element
        source = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          const url = URL.createObjectURL(file);
          img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("Image decode failed"));
          };
          img.src = url;
        });
        width = source.width;
        height = source.height;
      }
    } else {
      source = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error("Image decode failed"));
        };
        img.src = url;
      });
      width = source.width;
      height = source.height;
    }

    const maxDimension = 3840; // 4K resolution — superior quality for 300 DPI A4/A3 photo print
    let targetWidth = width;
    let targetHeight = height;

    if (width > maxDimension || height > maxDimension) {
      if (width > height) {
        targetHeight = Math.round((height * maxDimension) / width);
        targetWidth = maxDimension;
      } else {
        targetWidth = Math.round((width * maxDimension) / height);
        targetHeight = maxDimension;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if ("close" in source && typeof source.close === "function") source.close();
      return file;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

    if ("close" in source && typeof source.close === "function") source.close();

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92));
    if (!blob || blob.size >= file.size) {
      return file;
    }

    const cleanName = file.name.replace(/\.[^/.]+$/, "") + ".jpg";
    return new File([blob], cleanName, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

function uploadWithProgress<T>(
  url: string,
  formData: FormData,
  onProgress: (percent: number) => void,
): Promise<{ ok: boolean; status: number; data?: T; error?: string; failedFilename?: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.round((event.loaded / event.total) * 100);
        onProgress(Math.min(percent, 99));
      }
    };

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ ok: true, status: xhr.status, data });
        } else {
          const fallbackError =
            xhr.status === 413
              ? "File is too large for upload (413 Payload Too Large). Please choose a file under 25 MB or upload as PDF."
              : `Upload failed (HTTP ${xhr.status})`;
          resolve({
            ok: false,
            status: xhr.status,
            error: data?.error || fallbackError,
            failedFilename: data?.failedFilename,
          });
        }
      } catch {
        const fallbackError =
          xhr.status === 413
            ? "File is too large for upload (413 Payload Too Large). Please choose a file under 25 MB or upload as PDF."
            : `Upload failed (HTTP ${xhr.status}). Please try again.`;
        resolve({ ok: false, status: xhr.status, error: fallbackError });
      }
    };

    xhr.onerror = () => {
      resolve({
        ok: false,
        status: 0,
        error: "Network error during upload. Please check your connection and try again.",
      });
    };

    xhr.ontimeout = () => {
      resolve({ ok: false, status: 0, error: "Upload timed out. Please try again." });
    };

    xhr.timeout = 120000;
    xhr.send(formData);
  });
}

export function CustomerPrintFlow({
  shop: initialShop,
  identifier,
  initialPricingRules = [],
  initialOrderId = null,
  initialAccessToken = null,
  initialDraftOrder = null,
}: Props) {
  const [shop, setShop] = useState(initialShop);
  const [pricingRules, setPricingRules] = useState<PricingRule[]>(() =>
    (initialPricingRules || []).map((r) => ({
      ...r,
      side_mode: r.side_mode ?? "single_sided",
      price_per_page: Number(r.price_per_page),
      is_active: true,
    })),
  );
  const [priceChartOpen, setPriceChartOpen] = useState(false);

  const isDirectDraft = Boolean(initialDraftOrder || (initialOrderId && initialAccessToken));

  const initialDocs = useMemo<CustomerDocument[]>(() => {
    if (!initialDraftOrder?.documents || initialDraftOrder.documents.length === 0) return [];
    return initialDraftOrder.documents.map((d) => {
      const isImg = isRealImageDoc(d);
      const previewUrl = `/api/customer/document-preview?documentId=${d.id}&orderId=${initialDraftOrder.orderId}&token=${initialDraftOrder.accessToken}`;

      return {
        id: d.id,
        filename: d.filename,
        pageCount: d.pageCount,
        sizeBytes: d.sizeBytes || 0,
        isImage: isImg,
        previewUrl,
        ranges: [
          {
            startPage: 1,
            endPage: d.pageCount,
            colorMode: "black_and_white",
            paperSize: "a4",
            sideMode: "single_sided",
            copies: 1,
          },
        ],
      };
    });
  }, [initialDraftOrder]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        if (document.visibilityState === "hidden") return;
        const response = await fetch(`/api/public/shops/${encodeURIComponent(identifier)}/status`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Status unavailable");
        const data = await response.json();
        if (!controller.signal.aborted) setShop(data.shop);
      } catch {
        if (!controller.signal.aborted)
          setShop((previous) => ({
            ...previous,
            printer_status: "offline",
            bw_printer_status: "offline",
            color_printer_status: "offline",
            online_printers: [],
          }));
      }
    };
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 30000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [identifier]);

  // Step 0: Upload, Step 1: Configure & Crop, Step 2: Print Preview & Review, Step 3: Payment Online, Step 4: Counter Token
  const isPaidOnMount = Boolean(
    initialDraftOrder?.isAlreadySubmitted &&
      (initialDraftOrder.paymentMode === "razorpay" ||
        ["paid", "completed", "printing", "queued", "partially_printed"].includes(initialDraftOrder.status || ""))
  );
  const isAlreadySubmittedOnMount = Boolean(
    (initialDraftOrder?.isAlreadySubmitted && initialDraftOrder?.tokenNumber) || isPaidOnMount
  );
  const [step, setStep] = useState(() => (isPaidOnMount ? 3 : isAlreadySubmittedOnMount ? 4 : isDirectDraft ? 1 : 0));
  const [documents, setDocuments] = useState<CustomerDocument[]>(initialDocs);
  const [activeDocument, setActiveDocument] = useState(0);
  const [orderId, setOrderId] = useState<string | null>(initialDraftOrder?.orderId || initialOrderId);
  const [accessToken, setAccessToken] = useState<string | null>(initialDraftOrder?.accessToken || initialAccessToken);
  const [estimate, setEstimate] = useState<Estimate | null>(() => {
    if (initialDocs.length > 0 && initialPricingRules && initialPricingRules.length > 0) {
      try {
        const rules = initialPricingRules.map((r) => ({
          ...r,
          side_mode: r.side_mode ?? "single_sided",
          price_per_page: Number(r.price_per_page),
          is_active: true,
        }));
        const instant = calculatePricing(
          initialDocs.flatMap((d) => d.ranges),
          rules,
          "customer_fee",
        );
        return {
          total: instant.total,
          subtotal: instant.subtotal,
          platformFee: instant.platformFee,
          currency: "INR",
          totalPages: instant.totalPages,
          colorPages: instant.colorPages,
          blackAndWhitePages: instant.blackAndWhitePages,
        };
      } catch {
        // fallback below
      }
    }
    if (isPaidOnMount && initialDraftOrder) {
      const amt = Number(initialDraftOrder.totalAmount || 0);
      const pgs = Number(initialDraftOrder.totalPages || initialDocs.reduce((s, d) => s + (d.pageCount || 1), 0) || 1);
      return {
        total: amt,
        subtotal: amt,
        platformFee: 0,
        currency: "INR",
        totalPages: pgs,
        colorPages: Number(initialDraftOrder.colorPages || 0),
        blackAndWhitePages: Number(initialDraftOrder.blackAndWhitePages || pgs),
      };
    }
    return null;
  });
  const [busy, setBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedFiles, setFailedFiles] = useState<Record<string, string>>({});
  const [rejectedFiles, setRejectedFiles] = useState<Array<{ filename: string; reason: string }>>([]);
  const [tokenDetails, setTokenDetails] = useState<TokenDetails | null>(() => {
    if (initialDraftOrder?.isAlreadySubmitted && initialDraftOrder?.tokenNumber) {
      return {
        tokenNumber: initialDraftOrder.tokenNumber,
        publicOrderId: initialDraftOrder.orderPublicId,
        totalAmount: initialDraftOrder.totalAmount || 0,
        totalPages: initialDraftOrder.totalPages || 0,
        colorPages: initialDraftOrder.colorPages || 0,
        blackAndWhitePages: initialDraftOrder.blackAndWhitePages || 0,
        expiresAt: initialDraftOrder.expiresAt || new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
      };
    }
    return null;
  });
  const [resumedFromWhatsApp, setResumedFromWhatsApp] = useState(() => isDirectDraft);
  // Stable snapshot of current time — initialized once per mount
  const [nowSnapshot] = useState(() => Date.now());

  const rawTokensSnapshot = useSyncExternalStore(subscribeToTokens, getTokensSnapshot, getServerSnapshot);
  const savedTokens = useMemo<StoredToken[]>(() => {
    try {
      const parsed = JSON.parse(rawTokensSnapshot);
      if (!Array.isArray(parsed)) return [];
      const cutoff = nowSnapshot - 48 * 60 * 60 * 1000;
      return parsed.filter(
        (t) =>
          t &&
          typeof t.tokenNumber === "number" &&
          t.publicOrderId &&
          new Date(t.createdAt || t.expiresAt).getTime() > cutoff,
      );
    } catch {
      return [];
    }
  }, [rawTokensSnapshot, nowSnapshot]);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);

  function restoreSavedToken(token: StoredToken) {
    setTokenDetails({
      tokenNumber: token.tokenNumber,
      publicOrderId: token.publicOrderId,
      totalAmount: token.totalAmount,
      totalPages: token.totalPages,
      colorPages: token.colorPages,
      blackAndWhitePages: token.blackAndWhitePages,
      expiresAt: token.expiresAt,
    });
    const isUuid =
      typeof token.orderId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token.orderId);
    setOrderId(isUuid ? token.orderId! : null);
    setAccessToken(token.accessToken || "");
    setDocuments(
      (token.documentNames || []).map((name, i) => ({
        id: `restored-doc-${i}`,
        filename: name,
        pageCount: token.totalPages,
        sizeBytes: 0,
        ranges: [],
      })),
    );
    setStep(4);
    setError(null);
  }

  // Selected payment mode ("counter" or "online")
  const [selectedMode, setSelectedMode] = useState<"counter" | "online">(() =>
    initialShop.payment_mode === "counter" ? "counter" : "online",
  );

  // Image Cropper State
  const [cropperOpen, setCropperOpen] = useState(false);
  const [cropTargetDocIndex, setCropTargetDocIndex] = useState<number | null>(null);

  // Multi-Image Sheet State (Multiple Photos on 1 Page)
  const [multiImageModalOpen, setMultiImageModalOpen] = useState(false);
  const [multiImageInitialPreset, setMultiImageInitialPreset] = useState<LayoutTemplate>("grid-2-vert");
  const [multiImageInitialImages, setMultiImageInitialImages] = useState<
    { dataUrl: string; filename: string; documentId?: string }[]
  >([]);

  const existingDocImages = useMemo(() => {
    return documents
      .filter((d) => !d.isCombinedSheet && !d.filename.startsWith("multi-photo-sheet-"))
      .filter((d) => isRealImageDoc(d))
      .map((d) => ({
        documentId: d.id,
        dataUrl:
          d.previewUrl ||
          (orderId && accessToken
            ? `/api/customer/document-preview?documentId=${d.id}&orderId=${orderId}&token=${accessToken}`
            : ""),
        filename: d.filename,
      }))
      .filter((x) => Boolean(x.dataUrl));
  }, [documents, orderId, accessToken]);

  const handleOpenMultiImage = (initialDocIndex?: number, defaultPreset?: LayoutTemplate) => {
    const preset = defaultPreset || "grid-2-vert";
    setMultiImageInitialPreset(preset);

    const activeDoc = typeof initialDocIndex === "number" ? documents[initialDocIndex] : undefined;
    // Pool available photos (including current active sheet if user is editing or adding more)
    const rawImageDocs = documents.filter(
      (d) =>
        (!d.isCombinedSheet || d.id === activeDoc?.id) &&
        (!d.filename.startsWith("multi-photo-sheet-") || d.id === activeDoc?.id) &&
        (isRealImageDoc(d) || Boolean((d.isCombinedSheet || d.filename.startsWith("multi-photo-sheet-")) && d.id === activeDoc?.id)),
    );

    if (activeDoc) {
      const activeRawIndex = rawImageDocs.findIndex((d) => d.id === activeDoc.id);

      // Order pool starting from activeDoc, followed by all remaining uncombined photos, then any prior uncombined photos
      let orderedRawDocs = rawImageDocs;
      if (activeRawIndex !== -1) {
        orderedRawDocs = [...rawImageDocs.slice(activeRawIndex), ...rawImageDocs.slice(0, activeRawIndex)];
      }

      const reordered = orderedRawDocs
        .map((d) => ({
          documentId: d.id,
          dataUrl:
            d.previewUrl ||
            (orderId && accessToken
              ? `/api/customer/document-preview?documentId=${d.id}&orderId=${orderId}&token=${accessToken}`
              : ""),
          filename: d.filename,
        }))
        .filter((x) => Boolean(x.dataUrl));

      setMultiImageInitialImages(reordered.length > 0 ? reordered : existingDocImages);
    } else {
      setMultiImageInitialImages(existingDocImages);
    }
    setMultiImageModalOpen(true);
  };

  const activeTokenForShop = useMemo(() => {
    return savedTokens.find((t) => t.shopIdentifier === identifier && new Date(t.expiresAt).getTime() > nowSnapshot);
  }, [savedTokens, identifier, nowSnapshot]);

  const current = documents[activeDocument];
  const allValid =
    documents.length > 0 && documents.every((document) => !validateRanges(document.ranges, document.pageCount));

  // 1. Instant Synchronous Estimate Calculation (0ms perceived latency on clicks)
  useEffect(() => {
    if ((step === 1 || step === 2) && documents.length > 0 && allValid && pricingRules.length > 0) {
      const allRanges = documents.flatMap((d) => d.ranges);
      try {
        const instant = calculatePricing(allRanges, pricingRules, "customer_fee");
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setEstimate({
          total: instant.total,
          subtotal: instant.subtotal,
          platformFee: instant.platformFee,
          currency: "INR",
          totalPages: instant.totalPages,
          colorPages: instant.colorPages,
          blackAndWhitePages: instant.blackAndWhitePages,
        });
      } catch {
        // Fallback to server estimate
      }
    }
  }, [step, documents, allValid, pricingRules]);

  // 2. Background Server Estimate Sync
  const fetchEstimate = useCallback(
    async (docs: CustomerDocument[], currentOrderId: string, currentToken: string) => {
      try {
        const response = await fetch("/api/customer/estimate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shopIdentifier: identifier,
            accessToken: currentToken,
            configurations: docs.map(({ id, ranges }) => ({ orderId: currentOrderId, documentId: id, ranges })),
          }),
        });
        const result = await safeFetchJson<Estimate & { pricingRuleSnapshot?: PricingRule[] }>(response);
        if (result.ok && result.data) {
          setEstimate(result.data);
          if (result.data.pricingRuleSnapshot && result.data.pricingRuleSnapshot.length > 0) {
            setPricingRules(
              result.data.pricingRuleSnapshot.map((r) => ({
                ...r,
                side_mode: r.side_mode ?? "single_sided",
                price_per_page: Number(r.price_per_page),
                is_active: true,
              })),
            );
          }
        }
      } catch {
        // Fallback live estimate calculation
      }
    },
    [identifier],
  );

  // Auto calculate estimate whenever document configuration changes
  useEffect(() => {
    if ((step === 1 || step === 2) && orderId && accessToken && allValid && documents.length > 0) {
      const timer = setTimeout(() => {
        fetchEstimate(documents, orderId, accessToken);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [step, orderId, accessToken, documents, allValid, fetchEstimate]);

  // Auto-scroll to top smoothly whenever an error is set
  useEffect(() => {
    if (error) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [error]);

  // Auto-scroll to top when moving between steps
  useEffect(() => {
    if (step > 0) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [step]);

  // Open history modal when triggered from top header navbar
  useEffect(() => {
    const handleOpenHistory = () => setHistoryModalOpen(true);
    window.addEventListener("printsathi_open_history", handleOpenHistory);
    return () => window.removeEventListener("printsathi_open_history", handleOpenHistory);
  }, []);

  const loadedDraftOrderIdRef = useRef<string | null>(initialDraftOrder?.orderId || null);

  // Persist active web order draft in sessionStorage so accidental page refreshes don't lose uploaded documents
  useEffect(() => {
    if (typeof window === "undefined") return;
    const storageKey = `printsaathi_web_draft_${identifier}`;
    try {
      if (orderId && accessToken && step >= 1 && step < 3 && !isPaidOnMount) {
        sessionStorage.setItem(storageKey, JSON.stringify({ orderId, accessToken }));
      } else if (!orderId || step === 0 || step >= 4) {
        sessionStorage.removeItem(storageKey);
      }
    } catch {
      // ignore storage errors in private browsing
    }
  }, [identifier, orderId, accessToken, step, isPaidOnMount]);

  // Auto-resume draft order created via WhatsApp or saved in web sessionStorage
  useEffect(() => {
    let targetOrderId = initialOrderId;
    let targetToken = initialAccessToken;
    let isFromSession = false;

    if ((!targetOrderId || !targetToken) && !initialDraftOrder && typeof window !== "undefined") {
      try {
        const raw = sessionStorage.getItem(`printsaathi_web_draft_${identifier}`);
        if (raw) {
          const parsed = JSON.parse(raw) as { orderId?: string; accessToken?: string };
          if (parsed.orderId && parsed.accessToken) {
            targetOrderId = parsed.orderId;
            targetToken = parsed.accessToken;
            isFromSession = true;
          }
        }
      } catch {
        // ignore invalid JSON
      }
    }

    if (!targetOrderId || !targetToken) return;
    if (loadedDraftOrderIdRef.current === targetOrderId) return;
    let isSubscribed = true;

    async function loadDraftFromWhatsApp() {
      try {
        setBusy(true);
        setUploadStatus(isFromSession ? "Restoring your uploaded documents..." : "Connecting to your WhatsApp order draft...");
        const response = await fetch(
          `/api/customer/draft-order?orderId=${encodeURIComponent(targetOrderId!)}&accessToken=${encodeURIComponent(targetToken!)}`,
          { cache: "no-store" },
        );
        if (!response.ok) {
          if (isFromSession && typeof window !== "undefined") {
            sessionStorage.removeItem(`printsaathi_web_draft_${identifier}`);
          }
          const errData = await response.json().catch(() => ({}));
          if (isFromSession) return;
          throw new Error(errData.error || "Order draft is no longer available or has already been completed.");
        }
        const data = await response.json();
        if (!isSubscribed) return;

        if (isFromSession && data.isAlreadySubmitted && (data.status === "completed" || data.status === "cancelled" || data.status === "expired")) {
          if (typeof window !== "undefined") {
            sessionStorage.removeItem(`printsaathi_web_draft_${identifier}`);
          }
          return;
        }

        loadedDraftOrderIdRef.current = targetOrderId;

        const docs: CustomerDocument[] = (data.documents || []).map(
          (d: { id: string; filename: string; pageCount: number; sizeBytes?: number }) => {
            const isImg = isRealImageDoc(d);
            const previewUrl = `/api/customer/document-preview?documentId=${d.id}&orderId=${data.orderId}&token=${data.accessToken}`;

            return {
              id: d.id,
              filename: d.filename,
              pageCount: d.pageCount,
              sizeBytes: d.sizeBytes || 0,
              isImage: isImg,
              previewUrl,
              ranges: [
                {
                  startPage: 1,
                  endPage: d.pageCount,
                  colorMode: "black_and_white",
                  paperSize: "a4",
                  sideMode: "single_sided",
                  copies: 1,
                },
              ],
            };
          },
        );

        setOrderId(data.orderId);
        setAccessToken(data.accessToken);
        setDocuments(docs);

        if (data.isAlreadySubmitted) {
          if (data.tokenNumber) {
            setTokenDetails({
              tokenNumber: data.tokenNumber,
              publicOrderId: data.orderPublicId,
              totalAmount: data.totalAmount || 0,
              totalPages: data.totalPages || 0,
              colorPages: data.colorPages || 0,
              blackAndWhitePages: data.blackAndWhitePages || 0,
              expiresAt: data.expiresAt || new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
            });
            setStep(4);
            return;
          } else {
            // Already submitted/paid online order — reconstruct estimate before entering step 3
            let computed: Estimate | null = null;
            if (pricingRules.length > 0 && docs.length > 0) {
              try {
                const instant = calculatePricing(docs.flatMap((d) => d.ranges), pricingRules, "customer_fee");
                computed = {
                  total: instant.total,
                  subtotal: instant.subtotal,
                  platformFee: instant.platformFee,
                  currency: "INR",
                  totalPages: instant.totalPages,
                  colorPages: instant.colorPages,
                  blackAndWhitePages: instant.blackAndWhitePages,
                };
              } catch {}
            }
            const fallbackAmt = Number(data.totalAmount || 0);
            const fallbackPages = Number(data.totalPages || docs.reduce((s, d) => s + (d.pageCount || 1), 0) || 1);
            setEstimate(
              computed && (computed.total > 0 || fallbackAmt === 0)
                ? computed
                : {
                    total: fallbackAmt,
                    subtotal: fallbackAmt,
                    platformFee: 0,
                    currency: "INR",
                    totalPages: fallbackPages,
                    colorPages: Number(data.colorPages || 0),
                    blackAndWhitePages: Number(data.blackAndWhitePages || fallbackPages),
                  },
            );
            setStep(3);
            return;
          }
        }

        setActiveDocument(0);
        setResumedFromWhatsApp(true);
        setStep(1);

        if (pricingRules.length > 0) {
          try {
            const instant = calculatePricing(
              docs.flatMap((d) => d.ranges),
              pricingRules,
              "customer_fee",
            );
            setEstimate({
              total: instant.total,
              subtotal: instant.subtotal,
              platformFee: instant.platformFee,
              currency: "INR",
              totalPages: instant.totalPages,
              colorPages: instant.colorPages,
              blackAndWhitePages: instant.blackAndWhitePages,
            });
          } catch {
            // fallback
          }
        }
        void fetchEstimate(docs, data.orderId, data.accessToken);
      } catch (err) {
        if (isSubscribed) {
          setError(err instanceof Error ? err.message : "Failed to load order from WhatsApp link.");
        }
      } finally {
        setBusy(false);
        setUploadStatus(null);
      }
    }

    void loadDraftFromWhatsApp();
    return () => {
      isSubscribed = false;
    };
  }, [initialOrderId, initialAccessToken, fetchEstimate, pricingRules]);

  if (!shop.is_active || !shop.accepting_orders) {
    if (!isAlreadySubmittedOnMount && !tokenDetails && !isPaidOnMount) {
      return (
        <Alert
          tone={shop.status === "inactive" ? "error" : "warning"}
          title={shop.status === "inactive" ? "Shop unavailable" : "Orders are paused"}
        >
          This shop is not accepting new print orders right now.
        </Alert>
      );
    }
  }

  async function uploadFiles(files: File[], isAppending = false) {
    setError(null);
    setFailedFiles({});
    if (!files.length) {
      setError("Choose at least one document or image.");
      return;
    }
    const currentCount = isAppending ? documents.length : 0;
    if (currentCount + files.length > 10) {
      setError(`You can add up to 10 documents per order (${currentCount} already added).`);
      return;
    }
    const allowedExtensions = new Set([
      ".pdf",
      ".jpg",
      ".jpeg",
      ".png",
      ".webp",
      ".heic",
      ".heif",
      ".avif",
      ".svg",
      ".gif",
      ".bmp",
      ".tif",
      ".tiff",
      ".doc",
      ".docx",
      ".odt",
      ".rtf",
      ".ppt",
      ".pptx",
      ".odp",
      ".xls",
      ".xlsx",
      ".ods",
      ".txt",
      ".csv",
      ".md",
    ]);

    for (const f of files) {
      const lastDot = f.name.lastIndexOf(".");
      const ext = lastDot > 0 ? f.name.slice(lastDot).toLowerCase() : "";
      const hasAllowedMime = f.type.startsWith("image/") || f.type === "application/pdf";
      if (ext ? !allowedExtensions.has(ext) && !hasAllowedMime : !hasAllowedMime) {
        setFailedFiles({ [f.name]: "Unsupported file format" });
        setError(`"${f.name}" has an unsupported format. Please upload PDF, images, or Office documents.`);
        return;
      }
      if (f.size === 0) {
        setFailedFiles({ [f.name]: "File is empty (0 bytes)" });
        setError(`"${f.name}" is empty (0 bytes).`);
        return;
      }
    }

    setBusy(true);
    setUploadProgress(0);
    try {
      setUploadStatus(
        files.some((f) => f.type.startsWith("image/") || /\.(png|jpg|jpeg|webp|bmp|tif|tiff)$/i.test(f.name))
          ? "Optimizing & preparing images..."
          : "Preparing documents for upload...",
      );
      const processedFiles = await Promise.all(files.map((file) => optimizeImageForUpload(file)));

      for (const f of processedFiles) {
        if (f.size > 25 * 1024 * 1024) {
          setFailedFiles({ [f.name]: "Exceeds 25 MB upload limit" });
          setError(`"${f.name}" exceeds the 25 MB limit. Please choose a smaller file.`);
          setBusy(false);
          return;
        }
      }

      setUploadStatus(
        processedFiles.length > 1
          ? `Uploading ${processedFiles.length} documents (0%)...`
          : "Uploading document (0%)...",
      );
      const form = new FormData();
      form.append("shopIdentifier", identifier);
      if (isAppending && orderId && accessToken) {
        form.append("orderId", orderId);
        form.append("accessToken", accessToken);
      }
      processedFiles.forEach((file) => form.append("files", file));

      const uploadRes = await uploadWithProgress<{
        orderId: string;
        orderPublicId: string;
        accessToken: string;
        documents: CustomerDocument[];
        failedFilename?: string;
        failedFiles?: Array<{ filename: string; reason: string }>;
      }>("/api/customer/upload", form, (percent) => {
        setUploadProgress(percent);
        if (percent >= 99) {
          setUploadStatus("Processing documents & analyzing pages...");
        } else {
          setUploadStatus(
            processedFiles.length > 1
              ? `Uploading ${processedFiles.length} documents (${percent}%)...`
              : `Uploading document (${percent}%)...`,
          );
        }
      });

      if (!uploadRes.ok || !uploadRes.data) {
        if (uploadRes.failedFilename) {
          setFailedFiles({ [uploadRes.failedFilename]: uploadRes.error || "Failed to process" });
        }
        throw new Error(uploadRes.error || "Upload failed. Please try uploading again.");
      }
      const result = uploadRes.data;

      // Handle partially failed files (e.g. 4 succeeded, 1 password-protected)
      if (Array.isArray(result.failedFiles) && result.failedFiles.length > 0) {
        setRejectedFiles(result.failedFiles);
      } else {
        setRejectedFiles([]);
      }

      const filesByName = new Map<string, File[]>();
      for (const pf of processedFiles) {
        const queue = filesByName.get(pf.name) || [];
        queue.push(pf);
        filesByName.set(pf.name, queue);
      }

      const newDocs: CustomerDocument[] = result.documents.map((document: CustomerDocument) => {
        const matchingQueue = filesByName.get(document.filename);
        const matchingFile = matchingQueue && matchingQueue.length > 0 ? matchingQueue.shift() : undefined;
        const isImg = matchingFile
          ? Boolean(
              matchingFile.type.startsWith("image/") &&
                !matchingFile.name.match(/\.(pdf|docx?|xlsx?|pptx?|txt|csv|rtf|odt|ods|odp)$/i)
            )
          : isRealImageDoc(document);
        const previewUrl =
          matchingFile && isImg
            ? URL.createObjectURL(matchingFile)
            : `/api/customer/document-preview?documentId=${document.id}&orderId=${result.orderId}&token=${result.accessToken}`;

        return {
          ...document,
          filename: document.filename,
          pageCount: document.pageCount,
          isImage: isImg,
          originalFile: matchingFile,
          previewUrl,
          ranges: [
            {
              startPage: 1,
              endPage: document.pageCount,
              colorMode: "black_and_white",
              paperSize: "a4",
              sideMode: "single_sided",
              copies: 1,
            },
          ],
        };
      });

      const mergedDocs = isAppending ? [...documents, ...newDocs] : newDocs;

      // Calculate instant price snapshot locally with 0ms delay
      if (pricingRules.length > 0) {
        try {
          const instant = calculatePricing(
            mergedDocs.flatMap((d) => d.ranges),
            pricingRules,
            "customer_fee",
          );
          setEstimate({
            total: instant.total,
            subtotal: instant.subtotal,
            platformFee: instant.platformFee,
            currency: "INR",
            totalPages: instant.totalPages,
            colorPages: instant.colorPages,
            blackAndWhitePages: instant.blackAndWhitePages,
          });
        } catch {
          // Fallback to server sync
        }
      }

      setDocuments(mergedDocs);
      setOrderId(result.orderId);
      setAccessToken(result.accessToken);
      if (isAppending) {
        setActiveDocument(documents.length);
      }

      // Advance directly to Step 1: Configure & Crop
      setStep(1);

      // Sync server estimate asynchronously in background
      void fetchEstimate(mergedDocs, result.orderId, result.accessToken);
    } catch (uploadError) {
      let msg = uploadError instanceof Error ? uploadError.message : "Could not process or upload the files.";
      if (msg.includes("Unexpected end of JSON input")) {
        msg = "Server communication error. Please try uploading your files again.";
      }
      setError(msg);
    } finally {
      setBusy(false);
      setUploadStatus(null);
      setUploadProgress(null);
    }
  }

  function updateDocument(update: (document: CustomerDocument) => CustomerDocument) {
    setDocuments((items) => items.map((document, index) => (index === activeDocument ? update(document) : document)));
  }

  function updateRange(index: number, field: keyof PrintRange, value: string | number) {
    updateDocument((document) => ({
      ...document,
      ranges: document.ranges.map((range, rangeIndex) => {
        if (rangeIndex !== index) return range;
        if (field === "sideMode") {
          const allowDoubleSided = shop.allow_double_sided !== false;
          const sideValue = !allowDoubleSided || document.pageCount <= 1 ? "single_sided" : value;
          return { ...range, sideMode: sideValue as "single_sided" | "double_sided" };
        }
        if (field === "startPage" || field === "endPage" || field === "copies") {
          if (value === "" || value === undefined || value === null) {
            return { ...range, [field]: "" as unknown as number };
          }
          const cleaned = String(value).replace(/[^0-9]/g, "");
          if (!cleaned) return { ...range, [field]: "" as unknown as number };
          const num = parseInt(cleaned, 10);
          return {
            ...range,
            [field]: isNaN(num) ? ("" as unknown as number) : num,
          };
        }
        return { ...range, [field]: value };
      }),
    }));
  }

  function addRange() {
    if (!current || current.pageCount <= 1) return;
    const lastRange = current.ranges[current.ranges.length - 1];
    const lastEnd = Number(lastRange?.endPage) || 0;
    if (lastEnd >= current.pageCount) {
      setError(`All ${current.pageCount} pages are already covered by existing ranges.`);
      return;
    }
    const nextStartPage = Math.min(current.pageCount, lastEnd + 1);
    const nextEndPage = current.pageCount;
    const defaultMode =
      lastRange?.colorMode === "color" ? "black_and_white" : (lastRange?.colorMode ?? "black_and_white");
    const defaultSize = lastRange?.paperSize ?? "a4";
    const allowDoubleSided = shop.allow_double_sided !== false;
    const defaultSide =
      !allowDoubleSided || current.pageCount <= 1 ? "single_sided" : (lastRange?.sideMode ?? "single_sided");
    const defaultCopies = lastRange?.copies ?? 1;
    updateDocument((document) => ({
      ...document,
      ranges: [
        ...document.ranges,
        {
          startPage: nextStartPage,
          endPage: nextEndPage,
          colorMode: defaultMode,
          paperSize: defaultSize,
          sideMode: defaultSide,
          copies: defaultCopies,
        },
      ],
    }));
    setError(null);
  }

  function applyFirstPageColorPreset() {
    if (!current || current.pageCount < 2) return;
    const allowDoubleSided = shop.allow_double_sided !== false;
    const defaultSize = current.ranges[0]?.paperSize ?? "a4";
    const defaultCopies = current.ranges[0]?.copies ?? 1;
    updateDocument((document) => ({
      ...document,
      ranges: [
        {
          startPage: 1,
          endPage: 1,
          colorMode: "color",
          paperSize: defaultSize,
          sideMode: "single_sided",
          copies: defaultCopies,
        },
        {
          startPage: 2,
          endPage: document.pageCount,
          colorMode: "black_and_white",
          paperSize: defaultSize,
          sideMode: allowDoubleSided ? (document.ranges[0]?.sideMode ?? "single_sided") : "single_sided",
          copies: defaultCopies,
        },
      ],
    }));
    setError(null);
  }

  function removeRange(index: number) {
    updateDocument((document) => ({
      ...document,
      ranges: document.ranges.filter((_, rangeIndex) => rangeIndex !== index),
    }));
  }

  function deleteDocumentsFromServer(docIds: string[]) {
    if (!orderId || !accessToken || docIds.length === 0) return;
    const validUuidIds = docIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (validUuidIds.length === 0) return;
    void fetch("/api/customer/upload", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopIdentifier: identifier,
        orderId,
        accessToken,
        documentIds: validUuidIds,
      }),
    }).catch(() => {});
  }

  function removeDocument(index: number) {
    if (documents.length <= 1) {
      setError("An order needs at least one document. Upload another file first.");
      return;
    }
    const targetDoc = documents[index];
    if (targetDoc?.id) {
      deleteDocumentsFromServer([targetDoc.id]);
    }
    const nextDocuments = documents.filter((_, documentIndex) => documentIndex !== index);
    setDocuments(nextDocuments);
    setActiveDocument(Math.min(activeDocument, nextDocuments.length - 1));
    setEstimate(null);
    setError(null);
  }

  function resetOrder() {
    if (typeof window !== "undefined") {
      try {
        sessionStorage.removeItem(`printsaathi_web_draft_${identifier}`);
      } catch {
        // ignore
      }
    }
    setStep(0);
    setDocuments([]);
    setActiveDocument(0);
    setOrderId(null);
    setAccessToken(null);
    setEstimate(null);
    setTokenDetails(null);
    setError(null);
  }

  // Handle applied crop from ImageCropperModal
  async function handleApplyCrop(croppedBlob: Blob, croppedDataUrl: string) {
    if (cropTargetDocIndex === null) return;
    const targetDoc = documents[cropTargetDocIndex];
    if (!targetDoc) return;

    const capturedDocIndex = cropTargetDocIndex;
    const capturedTargetDocId = targetDoc.id;

    setBusy(true);
    setUploadStatus("Processing & updating cropped document... Please wait");
    setError(null);

    // Update local preview immediately
    setDocuments((docs) =>
      docs.map((doc, idx) =>
        idx === capturedDocIndex || doc.id === capturedTargetDocId
          ? {
              ...doc,
              previewUrl: croppedDataUrl,
              croppedImageUrl: croppedDataUrl,
            }
          : doc,
      ),
    );

    // Re-upload cropped image to update normalized print PDF on server
    if (orderId && accessToken) {
      try {
        const croppedFile = new File([croppedBlob], targetDoc.filename || "image.jpg", {
          type: "image/jpeg",
        });
        const form = new FormData();
        form.append("shopIdentifier", identifier);
        form.append("orderId", orderId);
        form.append("accessToken", accessToken);
        if (capturedTargetDocId) {
          form.append("replaceDocumentId", capturedTargetDocId);
        }
        form.append("files", croppedFile);

        const uploadRes = await safeFetchJson<{
          orderId: string;
          accessToken: string;
          documents: CustomerDocument[];
        }>(
          await fetch("/api/customer/upload", {
            method: "POST",
            body: form,
          }),
        );

        if (!uploadRes.ok || !uploadRes.data || uploadRes.data.documents.length === 0) {
          throw new Error(uploadRes.error || "Failed to update cropped document on server.");
        }

        const updatedServerDoc = uploadRes.data.documents[0];
        if (uploadRes.data.orderId) {
          setOrderId(uploadRes.data.orderId);
        }
        if (uploadRes.data.accessToken) {
          setAccessToken(uploadRes.data.accessToken);
        }

        let updatedDocs: CustomerDocument[] = [];
        setDocuments((docs) => {
          updatedDocs = docs.map((doc, idx) =>
            idx === capturedDocIndex || doc.id === capturedTargetDocId
              ? {
                  ...doc,
                  id: updatedServerDoc.id,
                  sizeBytes: updatedServerDoc.sizeBytes,
                  pageCount: updatedServerDoc.pageCount || doc.pageCount,
                }
              : doc,
          );
          return updatedDocs;
        });

        await fetchEstimate(
          updatedDocs,
          uploadRes.data.orderId || orderId,
          uploadRes.data.accessToken || accessToken,
        );
        setCropTargetDocIndex(null);
        setCropperOpen(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update cropped document on server.");
      } finally {
        setBusy(false);
        setUploadStatus(null);
      }
    } else {
      setBusy(false);
      setUploadStatus(null);
    }
  }

  // Handle multi-image page creation (compiles multiple photos onto 1 A4 page)
  async function handleApplyMultiImageSheet(
    blob: Blob,
    dataUrl: string,
    filename: string,
    usedDocInfo: { usedDocumentIds: string[]; usedFilenames: string[]; usedDataUrls: string[] },
  ) {
    const file = new File([blob], filename, { type: "image/jpeg" });

    setBusy(true);
    setUploadStatus("Uploading combined multi-photo print sheet...");
    try {
      const form = new FormData();
      form.append("shopIdentifier", identifier);
      if (orderId && accessToken) {
        form.append("orderId", orderId);
        form.append("accessToken", accessToken);
      }
      form.append("files", file);

      const uploadRes = await uploadWithProgress<{
        orderId: string;
        orderPublicId: string;
        accessToken: string;
        documents: CustomerDocument[];
      }>("/api/customer/upload", form, (percent) => {
        setUploadProgress(percent);
      });

      if (!uploadRes.ok || !uploadRes.data) {
        throw new Error(uploadRes.error || "Failed to upload combined print sheet.");
      }

      const newCombinedDoc = uploadRes.data.documents[uploadRes.data.documents.length - 1];
      const combinedCustomerDoc: CustomerDocument = {
        ...newCombinedDoc,
        filename: filename,
        pageCount: 1,
        isImage: true,
        isCombinedSheet: true,
        originalFile: file,
        previewUrl: dataUrl,
        ranges: [
          {
            startPage: 1,
            endPage: 1,
            colorMode: "black_and_white",
            paperSize: "a4",
            sideMode: "single_sided",
            copies: 1,
          },
        ],
      };

      // Identify consumed documents that were placed onto this sheet
      const usedIdSet = new Set(usedDocInfo.usedDocumentIds.filter(Boolean));
      const usedUrlSet = new Set(usedDocInfo.usedDataUrls.filter(Boolean));
      const usedNameSet = new Set(usedDocInfo.usedFilenames.filter(Boolean));

      const isDocUsed = (d: CustomerDocument) => {
        if (d.isCombinedSheet) return false; // Never remove already combined sheets!
        if (usedIdSet.has(d.id)) return true;
        if (d.previewUrl && usedUrlSet.has(d.previewUrl)) return true;
        if (usedIdSet.size === 0 && usedNameSet.has(d.filename)) return true;
        return false;
      };

      // Find index of the first consumed document so we can replace in place
      const firstConsumedIndex = documents.findIndex(isDocUsed);

      // Keep all non-consumed documents (remaining images + all PDFs)
      const consumedDocIds = documents.filter(isDocUsed).map((d) => d.id);
      if (consumedDocIds.length > 0) {
        deleteDocumentsFromServer(consumedDocIds);
      }
      const remainingDocs = documents.filter((d) => !isDocUsed(d));

      let nextDocs: CustomerDocument[];
      if (firstConsumedIndex !== -1) {
        const insertAt = Math.min(firstConsumedIndex, remainingDocs.length);
        nextDocs = [...remainingDocs.slice(0, insertAt), combinedCustomerDoc, ...remainingDocs.slice(insertAt)];
      } else {
        nextDocs = [...remainingDocs, combinedCustomerDoc];
      }

      setDocuments(nextDocs);

      // Find the index of the newly added combined sheet
      const combinedIndex = nextDocs.findIndex((d) => d.id === combinedCustomerDoc.id);

      // Check if there are remaining uncombined images after the combined sheet
      const nextRemainingRawDocIndex = nextDocs.findIndex(
        (d, idx) =>
          idx > combinedIndex &&
          !d.isCombinedSheet &&
          !d.filename.startsWith("multi-photo-sheet-") &&
          isRealImageDoc(d),
      );

      // If there are subsequent uncombined images, automatically focus on the next uncombined image
      // so the user can immediately take action and combine the remaining pages!
      // Otherwise, focus on the newly created combined sheet.
      if (nextRemainingRawDocIndex !== -1) {
        setActiveDocument(nextRemainingRawDocIndex);
      } else if (combinedIndex !== -1) {
        setActiveDocument(combinedIndex);
      } else {
        setActiveDocument(Math.max(0, nextDocs.length - 1));
      }

      setOrderId(uploadRes.data.orderId);
      setAccessToken(uploadRes.data.accessToken);

      // Instant price snapshot
      if (pricingRules.length > 0) {
        try {
          const instant = calculatePricing(
            nextDocs.flatMap((d) => d.ranges),
            pricingRules,
            "customer_fee",
          );
          setEstimate({
            total: instant.total,
            subtotal: instant.subtotal,
            platformFee: instant.platformFee,
            currency: "INR",
            totalPages: instant.totalPages,
            colorPages: instant.colorPages,
            blackAndWhitePages: instant.blackAndWhitePages,
          });
        } catch {
          // fallback
        }
      }

      setStep(1);
      await fetchEstimate(nextDocs, uploadRes.data.orderId, uploadRes.data.accessToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply combined photo sheet.");
    } finally {
      setBusy(false);
      setUploadStatus(null);
      setUploadProgress(null);
    }
  }

  function handleProceedToCounterToken() {
    if (!orderId || !accessToken || !allValid) return;
    setError(null);
    setTokenDetails(null);
    setStep(4);
  }

  async function handleProceedToPay() {
    if (!orderId || !accessToken || !allValid) return;
    setBusy(true);
    setUploadStatus("Preparing checkout... Please wait");
    setError(null);
    try {
      // 1. Refresh estimate
      const response = await fetch("/api/customer/estimate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopIdentifier: identifier,
          accessToken,
          configurations: documents.map(({ id, ranges }) => ({ orderId, documentId: id, ranges })),
        }),
      });
      const estimateRes = await safeFetchJson<Estimate>(response);
      if (!estimateRes.ok || !estimateRes.data) {
        throw new Error(estimateRes.error || "Could not calculate updated estimate.");
      }
      const result = estimateRes.data;
      setEstimate(result);

      // 2. Save configuration
      const configRes = await fetch("/api/customer/configure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopIdentifier: identifier,
          accessToken,
          configurations: documents.map(({ id, ranges }) => ({ orderId, documentId: id, ranges })),
          total: result.total,
          totalPages: result.totalPages,
          colorPages: result.colorPages,
          blackAndWhitePages: result.blackAndWhitePages,
        }),
      });
      const configData = await safeFetchJson<{ orderId: string; status: string }>(configRes);
      if (!configData.ok || !configData.data) {
        throw new Error(configData.error || "Could not save order configuration.");
      }

      // Advance to Step 3: Online Payment
      setStep(3);
    } catch (err) {
      let msg = err instanceof Error ? err.message : "Could not prepare configuration for payment.";
      if (msg.includes("Unexpected end of JSON input")) {
        msg = "Server communication error. Please try again.";
      }
      setError(msg);
    } finally {
      setBusy(false);
      setUploadStatus(null);
    }
  }

  return (
    <div className="mt-1 sm:mt-4 space-y-3.5 sm:space-y-6 pb-20 sm:pb-0">
      {/* Active Token Recovery Banner on Step 0 */}
      {step === 0 && activeTokenForShop && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5 sm:p-4 text-emerald-950 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex size-9 sm:size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white font-black font-mono shadow-xs text-sm sm:text-base">
              #{activeTokenForShop.tokenNumber}
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                Active Token #{activeTokenForShop.tokenNumber} in progress
              </p>
              <p className="text-[11px] text-emerald-700 flex items-center gap-1">
                <Clock3 className="size-3 shrink-0" />
                <span>
                  Expires in{" "}
                  {Math.max(1, Math.round((new Date(activeTokenForShop.expiresAt).getTime() - nowSnapshot) / 60000))}m ·
                  ₹{activeTokenForShop.totalAmount.toFixed(2)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => restoreSavedToken(activeTokenForShop)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition active:scale-95 shadow-xs cursor-pointer shrink-0"
          >
            <span>View Token</span>
            <ArrowRight className="size-3.5" />
          </button>
        </div>
      )}

      {/* 4-Stage Step Progress Indicator (Desktop Only - Hidden on Mobile for direct preview flow) */}
      <div className="hidden sm:block">
        <StepIndicator step={step} />
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {/* Stage 0: Upload Document */}
      {step === 0 ? (
        <>
          {documents.length > 0 && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50/90 p-3 sm:p-3.5 text-emerald-950 shadow-xs mb-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                  {documents.length} document{documents.length > 1 ? "s" : ""} uploaded
                </p>
                <p className="text-[11px] text-emerald-800">
                  Resume configuring your print options or upload additional files.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition active:scale-95 shadow-xs cursor-pointer shrink-0"
              >
                <span>Continue</span>
                <ArrowRight className="size-3.5" />
              </button>
            </div>
          )}
          <UploadStep
            busy={busy}
            uploadStatus={uploadStatus}
            uploadProgress={uploadProgress}
            failedFiles={failedFiles}
            onClearFailedFile={(filename) => {
              setFailedFiles((prev) => {
                const next = { ...prev };
                delete next[filename];
                return next;
              });
              setError(null);
            }}
            onSubmit={(files) => uploadFiles(files, false)}
            onOpenMultiImage={() => handleOpenMultiImage()}
            shop={shop}
          />
        </>
      ) : null}

      {/* Stage 1: Configure & Crop Options */}
      {step === 1 && !current ? (
        <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-2xl border border-slate-200/80 bg-white shadow-xs">
          <div className="size-10 sm:size-12 rounded-full border-3 border-emerald-600 border-t-transparent animate-spin mb-4" />
          <p className="text-sm font-bold text-slate-800">Opening your WhatsApp order...</p>
          <p className="text-xs text-slate-500 mt-1">Preparing your documents and preview...</p>
        </div>
      ) : null}

      {step === 1 && current ? (
        <>
          <ConfigureAndCropStep
            shop={shop}
            documents={documents}
            current={current}
            activeDocument={activeDocument}
            setActiveDocument={setActiveDocument}
            updateRange={updateRange}
            addRange={addRange}
            applyFirstPageColorPreset={applyFirstPageColorPreset}
            removeRange={removeRange}
            removeDocument={removeDocument}
            allValid={allValid}
            busy={busy}
            uploadStatus={uploadStatus}
            estimate={estimate}
            pricingRules={pricingRules}

            onOpenCropper={(docIndex) => {
              const target = documents[docIndex];
              if (!target || (!isRealImageDoc(target) && !target.isCombinedSheet && !target.filename.startsWith("multi-photo-sheet-"))) return;
              setCropTargetDocIndex(docIndex);
              setCropperOpen(true);
            }}
            onOpenMultiImage={(docIndex, defaultPreset) => handleOpenMultiImage(docIndex, defaultPreset)}
            onAddMoreFiles={(files) => uploadFiles(files, true)}
            rejectedFiles={rejectedFiles}
            onDismissRejectedFiles={() => setRejectedFiles([])}
            orderId={orderId}
            accessToken={accessToken}
            onProceedToPay={handleProceedToPay}
            onProceedToCounterToken={handleProceedToCounterToken}
            onOpenPriceChart={() => setPriceChartOpen(true)}
            onBack={() => setStep(0)}
          />
        </>
      ) : null}

      {/* Stage 2: Print Preview & Review */}
      {step === 2 && current ? (
        <PrintPreviewStep
          shop={shop}
          documents={documents}
          activeDocument={activeDocument}
          setActiveDocument={setActiveDocument}
          estimate={estimate}
          pricingRules={pricingRules}
          busy={busy}
          onBackToConfigure={() => setStep(1)}
          onProceedToPay={handleProceedToPay}
          onProceedToCounterToken={handleProceedToCounterToken}
          selectedMode={selectedMode}
          setSelectedMode={setSelectedMode}
        />
      ) : null}

      {/* Stage 3: Online Payment */}
      {step === 3 && orderId && estimate ? (
        <PaymentStep
          orderId={orderId}
          accessToken={accessToken}
          shop={shop}
          identifier={identifier}
          estimate={estimate}
          documents={documents}
          onReset={resetOrder}
        />
      ) : null}

      {/* Stage 4: Counter Token Queue */}
      {step === 4 && (orderId || tokenDetails) ? (
        <CounterTokenStep
          tokenDetails={tokenDetails}
          setTokenDetails={setTokenDetails}
          shop={shop}
          orderId={orderId || ""}
          accessToken={accessToken}
          documents={documents}
          estimate={estimate}
          setEstimate={setEstimate}
          onReset={resetOrder}
          onBackToConfigure={() => setStep(1)}
        />
      ) : null}

      {/* Image Cropper Modal */}
      {cropperOpen && cropTargetDocIndex !== null && documents[cropTargetDocIndex] && (
        <ImageCropperModal
          isOpen={cropperOpen}
          imageUrl={
            documents[cropTargetDocIndex].previewUrl ||
            (orderId && accessToken
              ? `/api/customer/document-preview?documentId=${documents[cropTargetDocIndex].id}&orderId=${orderId}&token=${accessToken}`
              : "")
          }
          filename={documents[cropTargetDocIndex].filename}
          onClose={() => {
            setCropperOpen(false);
            setCropTargetDocIndex(null);
          }}
          onApplyCrop={handleApplyCrop}
          onSwitchToMultiImage={() => {
            setCropperOpen(false);
            handleOpenMultiImage(cropTargetDocIndex, "grid-2-vert");
          }}
        />
      )}

      {/* Multi-Image Page Layout Modal (Multiple Photos on 1 Page) */}
      {multiImageModalOpen && (
        <MultiImagePageModal
          isOpen={multiImageModalOpen}
          initialPreset={multiImageInitialPreset}
          initialImages={multiImageInitialImages}
          existingDocImages={existingDocImages}
          onClose={() => {
            setMultiImageModalOpen(false);
            setMultiImageInitialImages([]);
          }}
          onApply={handleApplyMultiImageSheet}
        />
      )}

      {/* Print History & Stored Tokens Modal */}
      {historyModalOpen && (
        <RecentTokensModal
          isOpen={historyModalOpen}
          onClose={() => setHistoryModalOpen(false)}
          tokens={savedTokens}
          onSelectToken={(t) => {
            restoreSavedToken(t);
            setHistoryModalOpen(false);
          }}
        />
      )}

      {/* Footer Option: View Price Chart */}
      <div className="mt-4 border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <button
          type="button"
          onClick={() => setPriceChartOpen(true)}
          className="inline-flex items-center gap-1.5 font-bold text-emerald-700 hover:text-emerald-800 hover:underline transition cursor-pointer"
        >
          <FileText className="size-3.5 text-emerald-600" />
          <span>See Price Chart</span>
        </button>
        <span className="text-[11px] text-slate-400">
          Transparent volume rates for {shop.name}
        </span>
      </div>

      {/* Price Chart Modal */}
      {priceChartOpen && (
        <PriceChartModal
          isOpen={priceChartOpen}
          onClose={() => setPriceChartOpen(false)}
          shopName={shop.name}
          pricingRules={pricingRules}
        />
      )}
    </div>
  );
}

function StepIndicator({ step }: { step: number }) {
  // 2 clean stages: 0 = Upload, 1+ = Configure & Print
  const displayStep = step >= 1 ? 1 : 0;

  const stepList = [
    { short: "Upload", full: "1. Upload Documents" },
    { short: "Configure & Print", full: "2. Configure & Print" },
  ];

  return (
    <div className="relative rounded-2xl border border-slate-200/80 bg-white/95 backdrop-blur-sm p-1.5 sm:p-2 shadow-xs">
      <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
        {stepList.map((item, index) => {
          const isCurrent = displayStep === index;
          const isCompleted = displayStep > index;
          return (
            <div
              className={cn(
                "relative flex items-center justify-center gap-1 sm:gap-2 rounded-xl py-1.5 px-1 sm:py-2.5 sm:px-3 text-center text-[10px] sm:text-xs font-bold transition-all select-none min-w-0",
                isCurrent
                  ? "bg-emerald-600 text-white shadow-md shadow-emerald-900/20 ring-1 ring-emerald-500"
                  : isCompleted
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-slate-50 text-slate-400 border border-slate-200/60",
              )}
              key={item.full}
            >
              {isCompleted ? (
                <CheckCircle2 className="size-3.5 sm:size-4 text-emerald-600 shrink-0" />
              ) : (
                <span
                  className={cn(
                    "flex size-4 sm:size-5 shrink-0 items-center justify-center rounded-full text-[9px] sm:text-[11px] font-black transition-colors",
                    isCurrent ? "bg-white/20 text-white" : "bg-slate-200 text-slate-600",
                  )}
                >
                  {index + 1}
                </span>
              )}
              <span className="truncate">
                <span className="sm:hidden">{item.short}</span>
                <span className="hidden sm:inline">{item.full}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function UploadStep({
  shop,
  busy,
  uploadStatus,
  uploadProgress,
  failedFiles = {},
  onClearFailedFile,
  onSubmit,
}: {
  shop: PublicShop;
  busy: boolean;
  uploadStatus: string | null;
  uploadProgress: number | null;
  failedFiles?: Record<string, string>;
  onClearFailedFile?: (filename: string) => void;
  onSubmit: (files: File[]) => void;
  onOpenMultiImage?: () => void;
}) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reuploadInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const handleAddFiles = (newFiles: File[]) => {
    if (!newFiles.length) return;
    setSelectedFiles((current) => {
      const existing = new Set(current.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
      return [
        ...current,
        ...newFiles.filter((file) => !existing.has(`${file.name}:${file.size}:${file.lastModified}`)),
      ].slice(0, 10);
    });
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      handleAddFiles(files);
    }
  };

  return (
    <Card className="overflow-hidden border-slate-200/80 bg-white p-4 sm:p-7 shadow-lg shadow-slate-900/5 rounded-2xl sm:rounded-3xl">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (selectedFiles.length > 0) {
            onSubmit(selectedFiles);
          } else {
            fileInputRef.current?.click();
          }
        }}
      >
        {/* Hidden File Inputs */}
        <input
          ref={fileInputRef}
          className="sr-only"
          name="files"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.avif,.svg,.gif,.tif,.tiff,.doc,.docx,.odt,.rtf,.ppt,.pptx,.odp,.xls,.xlsx,.ods,.txt,.csv,.md"
          multiple
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            handleAddFiles(files);
            e.currentTarget.value = "";
          }}
        />
        <input
          ref={cameraInputRef}
          className="sr-only"
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            handleAddFiles(files);
            e.currentTarget.value = "";
          }}
        />

        {/* Drag & Drop Upload Zone - Clicking anywhere opens file selector */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => {
            fileInputRef.current?.click();
          }}
          className={cn(
            "group relative flex min-h-48 cursor-pointer flex-col items-center justify-center rounded-2xl sm:rounded-3xl border-2 border-dashed p-6 text-center transition-all duration-300",
            isDragging
              ? "border-emerald-600 bg-emerald-50 ring-4 ring-emerald-500/20 scale-[1.01]"
              : selectedFiles.length > 0
                ? "border-slate-300 bg-slate-50/50 hover:border-emerald-600 hover:bg-emerald-50/30"
                : "border-emerald-400 bg-emerald-50/40 hover:border-emerald-600 hover:bg-emerald-50/70 shadow-xs",
          )}
        >
          {/* Solid Emerald Icon */}
          <div className="flex size-14 sm:size-16 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-900/20 transition-transform group-hover:scale-105">
            <FileUp className="size-7 sm:size-8" />
          </div>

          <p className="mt-3.5 text-base sm:text-lg font-black text-slate-900 tracking-tight">
            {isDragging
              ? "Drop documents here to upload!"
              : selectedFiles.length > 0
                ? "Add more files or configure below"
                : "Tap to Choose Document or Take Photo"}
          </p>
          <p className="mt-1 text-xs text-slate-500 max-w-md leading-relaxed">
            Drag &amp; drop files here or use the buttons below. Supports PDF, Photos (JPG/PNG), Word documents up to
            25MB.
          </p>

          {/* Direct Action Buttons Inside Zone */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm shadow-emerald-900/20 hover:bg-emerald-700 transition active:scale-95 cursor-pointer"
            >
              <FileUp className="size-4" />
              <span>Browse Files</span>
            </button>
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 shadow-xs transition hover:bg-slate-50 hover:border-emerald-600 hover:text-emerald-700 active:scale-95 cursor-pointer"
            >
              <Camera className="size-4 text-emerald-600" />
              <span>Scan with Camera</span>
            </button>
          </div>
        </div>

        {/* Selected Files List */}
        {selectedFiles.length > 0 ? (
          <div className="mt-4 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-600" />
                {selectedFiles.length} file{selectedFiles.length === 1 ? "" : "s"} ready to upload
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 hover:text-emerald-700 transition cursor-pointer"
              >
                <Plus className="size-3.5" /> Add more
              </button>
            </div>

            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {selectedFiles.map((file, idx) => {
                const ext = file.name.slice(file.name.lastIndexOf(".")).toUpperCase();
                const isPdf = ext === ".PDF";
                const isImg = [".PNG", ".JPG", ".JPEG", ".WEBP"].includes(ext);
                const fileError = failedFiles[file.name];

                return (
                  <div
                    key={`${file.name}-${idx}`}
                    className={cn(
                      "flex flex-col gap-1 rounded-xl border p-3 text-xs transition",
                      fileError
                        ? "border-rose-300 bg-rose-50/80 ring-2 ring-rose-400/20"
                        : "border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300 hover:shadow-xs",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5 truncate pr-2">
                        <span
                          className={cn(
                            "rounded-lg px-2 py-1 text-[10px] font-black uppercase shrink-0 tracking-wider",
                            fileError
                              ? "bg-rose-200 text-rose-800"
                              : isPdf
                                ? "bg-rose-100 text-rose-700"
                                : isImg
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-blue-100 text-blue-700",
                          )}
                        >
                          {ext.replace(".", "") || "DOC"}
                        </span>
                        <span
                          className={cn(
                            "truncate font-semibold",
                            fileError ? "text-rose-900 line-through decoration-rose-400" : "text-slate-800",
                          )}
                        >
                          {file.name}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          ({(file.size / 1024 / 1024).toFixed(1)} MB)
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onClearFailedFile?.(file.name);
                          setSelectedFiles((files) => files.filter((_, i) => i !== idx));
                        }}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-100 hover:text-rose-700 transition cursor-pointer shrink-0"
                        aria-label="Remove file"
                        title="Remove file"
                      >
                        <Trash2 className={cn("size-4", fileError ? "text-rose-600" : "text-slate-400")} />
                      </button>
                    </div>

                    {fileError && (
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-rose-600 pl-0.5">
                        <AlertCircle className="size-3.5 shrink-0 text-rose-600" />
                        <span className="truncate">{fileError} (Click trash icon to remove)</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {selectedFiles.some((f) => /\.(docx?|odt|rtf|pptx?|xlsx?)$/i.test(f.name)) && (
              <div className="flex items-start gap-2.5 rounded-xl bg-blue-50/80 p-3 text-xs text-blue-900 border border-blue-200/70">
                <Info className="size-4 text-blue-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Layout tip:</strong> Word documents are automatically prepared for printing. For 100% exact
                  fonts and margins as seen on your screen, uploading as <strong>PDF</strong> is recommended.
                </span>
              </div>
            )}
          </div>
        ) : null}

        {/* PRIMARY CONTINUE BUTTON */}
        <div className="mt-5 space-y-3">
          {busy && (
            <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 shadow-xs">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-900">
                <span className="flex items-center gap-2">
                  <LoaderCircle className="size-4 animate-spin text-emerald-600" />
                  {uploadStatus || "Uploading & preparing documents..."}
                </span>
                {uploadProgress !== null && <span>{uploadProgress}%</span>}
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-emerald-100">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all duration-200"
                  style={{ width: `${uploadProgress ?? 100}%` }}
                />
              </div>
            </div>
          )}

          {selectedFiles.length === 0 ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-6 py-4 text-base font-bold text-white shadow-sm shadow-emerald-900/20 transition-all hover:bg-emerald-700 active:bg-emerald-800 cursor-pointer"
            >
              <FileUp className="size-5" />
              <span>Select Document to Continue</span>
              <ArrowRight className="size-4 opacity-80" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-6 py-4 text-base font-bold text-white shadow-sm shadow-emerald-900/20 transition-all hover:bg-emerald-700 active:bg-emerald-800 cursor-pointer disabled:opacity-60 disabled:pointer-events-none"
            >
              {busy ? (
                <>
                  <LoaderCircle className="size-5 animate-spin" />
                  <span>{uploadStatus || "Uploading & Analyzing Pages..."}</span>
                </>
              ) : (
                <>
                  <Sparkles className="size-5 text-emerald-200" />
                  <span>
                    Continue with {selectedFiles.length} File{selectedFiles.length === 1 ? "" : "s"} (Configure &amp;
                    Print)
                  </span>
                  <ArrowRight className="size-5" />
                </>
              )}
            </button>
          )}
        </div>
      </form>

      {/* Supported format badges */}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
        <span className="font-semibold text-slate-800">Supported:</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">PDF</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">Photos (PNG/JPG)</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">Word (.docx)</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">Excel / PPT</span>
      </div>

      {/* Connected Printer Status */}
      <div className="mt-3.5">
        {shop.online_printers && shop.online_printers.length > 0 ? (
          <div className="rounded-xl bg-emerald-50/80 px-3.5 py-2 text-xs text-emerald-900 border border-emerald-200/80 flex items-center justify-between shadow-2xs">
            <span className="inline-flex items-center gap-2 font-semibold">
              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
              Shop Printer Ready: <b>{shop.online_printers[0].name}</b>
            </span>
            <span className="text-[11px] text-emerald-700 font-bold">
              {shop.online_printers[0].isColor ? "Color + B&W" : "B&W"}
            </span>
          </div>
        ) : (
          <div className="rounded-xl bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900 border border-amber-200/80 flex items-center gap-2 shadow-2xs">
            <Printer className="size-4 text-amber-600 shrink-0" />
            <span>Printer might not be connected. Please re-try in a few moments, or generate a 1-hour counter token!</span>
          </div>
        )}
      </div>
    </Card>
  );
}

function getOptimizedPreviewUrl(url?: string, width = 360) {
  if (!url) return "";
  if (url.startsWith("/api/customer/document-preview") || url.includes("/document-preview?")) {
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}w=${width}`;
  }
  return url;
}

/** Resolves the preview image URL, preserving page-1/image paths and passing `page` for PDF pages > 1. */
export function resolveFullscreenPreviewUrl(params: {
  documentId?: string | null;
  previewUrl?: string | null;
  pageNum: number;
  isImage: boolean;
  orderId?: string | null;
  accessToken?: string | null;
  width?: number;
}): string {
  const { documentId, previewUrl, pageNum, isImage, orderId, accessToken, width = 1400 } = params;
  const fallbackApiUrl =
    documentId && orderId && accessToken
      ? `/api/customer/document-preview?documentId=${encodeURIComponent(documentId)}&orderId=${encodeURIComponent(orderId)}&token=${encodeURIComponent(accessToken)}`
      : "";
  const baseUrl = previewUrl || fallbackApiUrl;
  if (!baseUrl) return "";

  if (isImage || pageNum <= 1) {
    return getOptimizedPreviewUrl(baseUrl, width);
  }

  const isDocPreviewApi =
    baseUrl.startsWith("/api/customer/document-preview") || baseUrl.includes("/document-preview?");
  const pagedBaseUrl = isDocPreviewApi ? baseUrl : fallbackApiUrl;
  if (!pagedBaseUrl) return "";

  const [pathPart, queryPart = ""] = pagedBaseUrl.split("?");
  const searchParams = new URLSearchParams(queryPart);
  searchParams.set("page", String(Math.max(1, Math.floor(pageNum))));
  return getOptimizedPreviewUrl(`${pathPart}?${searchParams.toString()}`, width);
}

type BrowserPdfLib = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: Uint8Array; verbosity?: number }) => {
    promise: Promise<{
      numPages: number;
      getPage: (pageNumber: number) => Promise<{
        getViewport: (opts: { scale: number }) => { width: number; height: number };
        render: (opts: {
          canvasContext: CanvasRenderingContext2D;
          viewport: { width: number; height: number };
        }) => { promise: Promise<void> };
      }>;
      destroy?: () => Promise<void>;
    }>;
    destroy?: () => Promise<void>;
  };
};

let browserPdfLibPromise: Promise<BrowserPdfLib | null> | null = null;
const browserPdfPageDataCache = new Map<string, string>();
const MAX_BROWSER_PDF_PREVIEW_CACHE = 40;

function isLocalPdfFile(file?: File | null): file is File {
  if (!file) return false;
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function getBrowserPdfLib(): Promise<BrowserPdfLib | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const w = window as unknown as Record<string, unknown>;
  const existing = (w.pdfjsLib || w["pdfjs-dist/build/pdf"]) as BrowserPdfLib | undefined;
  if (existing?.getDocument) {
    existing.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.js";
    return Promise.resolve(existing);
  }
  if (browserPdfLibPromise) return browserPdfLibPromise;

  browserPdfLibPromise = new Promise<BrowserPdfLib | null>((resolve) => {
    const script = document.createElement("script");
    script.src = "/vendor/pdfjs/pdf.min.js";
    script.async = true;
    script.onload = () => {
      const loaded = (w.pdfjsLib || w["pdfjs-dist/build/pdf"]) as BrowserPdfLib | undefined;
      if (loaded?.getDocument) {
        loaded.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.js";
        resolve(loaded);
      } else {
        browserPdfLibPromise = null;
        resolve(null);
      }
    };
    script.onerror = () => {
      browserPdfLibPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return browserPdfLibPromise;
}

async function renderBrowserPdfPageDataUrl(
  file: File,
  docKey: string,
  pageNum: number,
  targetWidth = 800,
): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const safePage = Math.max(1, Math.floor(pageNum));
  const cacheKey = `${docKey}:${safePage}:${targetWidth}`;
  const cached = browserPdfPageDataCache.get(cacheKey);
  if (cached) return cached;

  try {
    const pdfjsLib = await getBrowserPdfLib();
    if (!pdfjsLib) return null;

    const bytes = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjsLib.getDocument({ data: bytes, verbosity: 0 });
    let pdfDoc: Awaited<typeof loadingTask.promise> | null = null;
    try {
      pdfDoc = await loadingTask.promise;
      if (!pdfDoc || pdfDoc.numPages < 1) return null;
      const clampedPage = Math.min(safePage, pdfDoc.numPages);
      const page = await pdfDoc.getPage(clampedPage);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(2.2, Math.max(0.7, targetWidth / Math.max(1, v1.width)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
      canvas.width = 0;
      canvas.height = 0;

      if (browserPdfPageDataCache.has(cacheKey)) browserPdfPageDataCache.delete(cacheKey);
      browserPdfPageDataCache.set(cacheKey, dataUrl);
      while (browserPdfPageDataCache.size > MAX_BROWSER_PDF_PREVIEW_CACHE) {
        const oldest = browserPdfPageDataCache.keys().next().value;
        if (!oldest) break;
        browserPdfPageDataCache.delete(oldest);
      }
      return dataUrl;
    } finally {
      await pdfDoc?.destroy?.().catch(() => {});
      await loadingTask?.destroy?.().catch(() => {});
    }
  } catch {
    return null;
  }
}

function LazyPreviewImage(props: {
  src?: string;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  fallback?: React.ReactNode;
  isImage?: boolean;
}) {
  return <LazyPreviewImageInner key={props.src || "empty"} {...props} />;
}

function LazyPreviewImageInner({
  src,
  alt,
  className,
  style,
  fallback,
  isImage,
}: {
  src?: string;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  fallback?: React.ReactNode;
  isImage?: boolean;
}) {
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isVisible, setIsVisible] = useState(() => typeof window === "undefined" || typeof IntersectionObserver === "undefined");
  const containerRef = useRef<HTMLDivElement>(null);
  const [cacheBust, setCacheBust] = useState(0);
  const pollCountRef = useRef(0);

  useEffect(() => {
    if (!src) return;
    const el = containerRef.current;
    if (!el) return;

    if (typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "150px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);

  const [retryCount, setRetryCount] = useState(0);

  const handleImageError = () => {
    if (retryCount < 2) {
      setTimeout(() => {
        setRetryCount((prev) => prev + 1);
      }, 500);
    } else {
      setHasError(true);
    }
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    setIsLoaded(true);
    const img = e.currentTarget;
    // Detect if this image received the temporary placeholder SVG (viewBox 0 0 480 600)
    const isPreviewApi = Boolean(src && src.includes("/document-preview"));
    if ((isImage || isPreviewApi) && pollCountRef.current < 5) {
      if (img.naturalWidth === 480 && img.naturalHeight === 600) {
        pollCountRef.current += 1;
        setTimeout(() => {
          setCacheBust(Date.now());
        }, 1200);
      }
    }
  };

  if (!src || hasError) {
    return <>{fallback || <FileText className="size-8 text-slate-300" />}</>;
  }

  const finalSrc = src ? (cacheBust ? `${src}${src.includes("?") ? "&" : "?"}_t=${cacheBust}` : src) : "";

  return (
    <div ref={containerRef} className="relative flex h-full w-full items-center justify-center overflow-hidden">
      {(!isVisible || !isLoaded) && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100/90 animate-pulse">
          <FileText className="size-5 sm:size-6 text-slate-300" />
        </div>
      )}

      {isVisible && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`${retryCount}-${cacheBust}`}
          src={finalSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={handleImageLoad}
          onError={handleImageError}
          className={cn(
            className,
            "transition-opacity duration-200",
            isLoaded ? "opacity-100" : "opacity-0"
          )}
          style={style}
        />
      )}
    </div>
  );
}

function LargeSheetPreviewCarousel({
  documents,
  activeDocument,
  setActiveDocument,
  orderId,
  accessToken,
  onOpenFullscreen,
  onRemoveDocument,
  onBack,
}: {
  documents: CustomerDocument[];
  activeDocument: number;
  setActiveDocument: (index: number) => void;
  orderId?: string | null;
  accessToken?: string | null;
  onOpenFullscreen: (docIndex: number, pageNum: number) => void;
  onRemoveDocument: (docIndex: number) => void;
  onBack?: () => void;
}) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const isScrollingByCode = useRef(false);
  const scrollTimer = useRef<NodeJS.Timeout | null>(null);
  const [clientPdfPreviews, setClientPdfPreviews] = useState<Record<string, string>>({});

  // Render exact selected page locally from originalFile when customer uploads a multi-page PDF directly
  useEffect(() => {
    const activeDoc = documents[activeDocument];
    if (!activeDoc) return;
    const docIsImage =
      isRealImageDoc(activeDoc) ||
      Boolean(activeDoc.isCombinedSheet || activeDoc.filename?.startsWith("multi-photo-sheet-"));
    if (docIsImage || !isLocalPdfFile(activeDoc.originalFile)) return;

    const targetPage = Math.max(1, Math.min(activeDoc.pageCount || 1, Number(activeDoc.ranges[0]?.startPage) || 1));
    const docKey = activeDoc.id || `idx-${activeDocument}`;
    const cacheKey = `${docKey}:${targetPage}:800`;
    if (clientPdfPreviews[cacheKey]) return;

    let cancelled = false;
    void renderBrowserPdfPageDataUrl(activeDoc.originalFile, docKey, targetPage, 800).then((dataUrl) => {
      if (!cancelled && dataUrl) {
        setClientPdfPreviews((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: dataUrl }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeDocument, documents, clientPdfPreviews]);

  // Sync scroll position to active document when activeDocument changes
  useEffect(() => {
    const container = scrollContainerRef.current;
    const targetCard = cardRefs.current[activeDocument];
    if (container && targetCard) {
      const targetLeft = Math.max(0, targetCard.offsetLeft - (container.clientWidth - targetCard.offsetWidth) / 2);
      if (Math.abs(container.scrollLeft - targetLeft) > 15) {
        isScrollingByCode.current = true;
        container.scrollTo({ left: targetLeft, behavior: "smooth" });
        const timer = setTimeout(() => {
          isScrollingByCode.current = false;
        }, 350);
        return () => clearTimeout(timer);
      }
    }
  }, [activeDocument]);

  // Sync active document when user scrolls carousel
  const handleScroll = useCallback(() => {
    if (isScrollingByCode.current) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => {
      if (isScrollingByCode.current) return;
      const containerCenter = container.scrollLeft + container.clientWidth / 2;
      let closestIndex = activeDocument;
      let minDistance = Infinity;

      cardRefs.current.forEach((card, index) => {
        if (!card) return;
        const cardCenter = card.offsetLeft + card.offsetWidth / 2;
        const dist = Math.abs(containerCenter - cardCenter);
        if (dist < minDistance) {
          minDistance = dist;
          closestIndex = index;
        }
      });

      if (closestIndex !== activeDocument && closestIndex >= 0 && closestIndex < documents.length) {
        setActiveDocument(closestIndex);
      }
    }, 80);
  }, [activeDocument, documents.length, setActiveDocument]);

  return (
    <div className="w-full select-none pt-0 sm:pt-0.5 pb-1">
      {/* Horizontal Snap Carousel */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex items-center gap-3.5 sm:gap-5 overflow-x-auto snap-x snap-mandatory px-6 sm:px-10 py-1 no-scrollbar scroll-smooth"
        style={{ scrollSnapType: "x mandatory", WebkitOverflowScrolling: "touch" }}
      >
        {documents.map((doc, idx) => {
          const isActive = activeDocument === idx;
          const isColor = doc.ranges[0]?.colorMode === "color";
          const docIsImage =
            isRealImageDoc(doc) ||
            Boolean(doc.isCombinedSheet || doc.filename?.startsWith("multi-photo-sheet-"));
          const activePreviewPage = docIsImage
            ? 1
            : Math.max(1, Math.min(doc.pageCount || 1, Number(doc.ranges[0]?.startPage) || 1));
          const docPreviewUrl =
            doc.previewUrl ||
            (orderId && accessToken
              ? `/api/customer/document-preview?documentId=${doc.id}&orderId=${orderId}&token=${accessToken}`
              : "");
          const thumbUrl = resolveFullscreenPreviewUrl({
            documentId: doc.id,
            previewUrl: docPreviewUrl,
            pageNum: activePreviewPage,
            isImage: docIsImage,
            orderId,
            accessToken,
            width: 800,
          });
          const localClientKey = `${doc.id || `idx-${idx}`}:${activePreviewPage}:800`;
          const effectiveThumbSrc = (!docIsImage && clientPdfPreviews[localClientKey]) || thumbUrl;

          return (
            <div
              key={doc.id || idx}
              ref={(el) => {
                cardRefs.current[idx] = el;
              }}
              onClick={() => {
                if (isActive) {
                  onOpenFullscreen(idx, activePreviewPage);
                } else {
                  setActiveDocument(idx);
                }
              }}
              className={cn(
                "group relative shrink-0 snap-center rounded-2xl bg-white border transition-all duration-200 cursor-pointer overflow-hidden p-2 sm:p-2.5 flex flex-col items-center justify-center",
                "w-[78vw] max-w-[325px] sm:max-w-[360px] aspect-[1/1.414] max-h-[46vh] sm:max-h-[50vh]",
                isActive
                  ? "border-slate-300 shadow-xl shadow-slate-900/10 ring-1 ring-slate-900/5"
                  : "border-slate-200/80 shadow-md shadow-slate-900/5 opacity-80 hover:opacity-100"
              )}
            >
              {/* Top-Left Back Button over the preview image */}
              {onBack && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onBack();
                  }}
                  className="absolute top-2.5 left-2.5 z-20 flex size-7.5 sm:size-8.5 items-center justify-center rounded-full bg-white/95 border border-slate-200/90 text-slate-700 shadow-md hover:bg-white hover:text-slate-900 active:scale-90 transition cursor-pointer backdrop-blur-xs"
                  title="Go back"
                  aria-label="Go back"
                >
                  <ChevronLeft className="size-4.5 sm:size-5" />
                </button>
              )}

              {/* Top-Right Delete (X) Button */}
              {documents.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveDocument(idx);
                  }}
                  className="absolute top-2.5 right-2.5 z-20 flex size-6 sm:size-7 items-center justify-center rounded-full bg-white/95 border border-slate-200/90 text-slate-500 shadow-sm hover:text-rose-600 hover:bg-rose-50 hover:border-rose-200 active:scale-90 transition cursor-pointer"
                  title="Remove this document"
                  aria-label="Remove document"
                >
                  <X className="size-3.5" />
                </button>
              )}

              {/* Document Sheet Display */}
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl bg-slate-50/50">
                <LazyPreviewImage
                  src={effectiveThumbSrc}
                  alt={`Preview of ${doc.filename}`}
                  isImage={doc.isImage}
                  className={cn(
                    "h-full w-full object-contain rounded-lg transition-all",
                    !isColor && "grayscale contrast-105 brightness-95"
                  )}
                  style={!isColor ? { filter: "grayscale(100%) contrast(1.1) brightness(0.96)" } : undefined}
                  fallback={
                    <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
                      <div className="flex size-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 shadow-inner">
                        <FileText className="size-7" />
                      </div>
                      <p className="text-xs font-bold text-slate-700 max-w-[180px] truncate">{doc.filename}</p>
                      <span className="text-[10px] text-slate-400 font-medium">
                        {doc.pageCount} {doc.pageCount === 1 ? "page" : "pages"}
                      </span>
                    </div>
                  }
                />

                {/* Subtle zoom hint overlay */}
                <div className="pointer-events-none absolute bottom-2 inset-x-2 flex items-center justify-center">
                  <span className="rounded-full bg-slate-900/70 text-white px-2.5 py-0.5 text-[9px] font-semibold shadow-xs flex items-center gap-1 backdrop-blur-xs opacity-75 group-hover:opacity-100 transition-opacity">
                    <ZoomIn className="size-2.5" />
                    {!docIsImage && doc.pageCount > 1 && activePreviewPage > 1
                      ? `Page ${activePreviewPage} · Tap to zoom`
                      : "Tap to zoom"}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Dark Pill Indicator underneath sheet (e.g. 1/2 •) */}
      <div className="flex items-center justify-center gap-1.5 pt-2 pb-0.5">
        <span className="rounded-full bg-neutral-900 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
          {activeDocument + 1}/{documents.length}
        </span>
        {documents.length > 1 && (
          <div className="flex items-center gap-1.5 pl-0.5">
            {documents.map((_, dotIdx) => (
              <button
                key={dotIdx}
                type="button"
                onClick={() => setActiveDocument(dotIdx)}
                className={cn(
                  "size-1.5 rounded-full transition-all duration-200 cursor-pointer",
                  dotIdx === activeDocument ? "bg-neutral-800 scale-125" : "bg-slate-300 hover:bg-slate-400"
                )}
                aria-label={`Go to document ${dotIdx + 1}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ConfigureAndCropStep({
  shop,
  documents,
  current,
  activeDocument,
  setActiveDocument,
  updateRange,
  addRange,
  applyFirstPageColorPreset,
  removeRange,
  removeDocument,
  allValid,
  busy,
  uploadStatus,
  estimate,
  onOpenCropper,
  onOpenMultiImage,
  onAddMoreFiles,
  rejectedFiles,
  onDismissRejectedFiles,
  orderId,
  accessToken,
  onProceedToPay,
  onProceedToCounterToken,
  onOpenPriceChart,
  onBack,
  pricingRules = [],
}: {
  shop: PublicShop;
  documents: CustomerDocument[];
  current: CustomerDocument;
  activeDocument: number;
  setActiveDocument: (index: number) => void;
  updateRange: (index: number, field: keyof PrintRange, value: string | number) => void;
  addRange: () => void;
  applyFirstPageColorPreset: () => void;
  removeRange: (index: number) => void;
  removeDocument: (index: number) => void;
  allValid: boolean;
  busy: boolean;
  uploadStatus?: string | null;
  estimate?: Estimate | null;
  onOpenCropper: (docIndex: number) => void;
  onOpenMultiImage: (initialDocIndex?: number, defaultPreset?: LayoutTemplate) => void;
  onAddMoreFiles: (files: File[]) => void;
  rejectedFiles?: Array<{ filename: string; reason: string }>;
  onDismissRejectedFiles?: () => void;
  orderId?: string | null;
  accessToken?: string | null;
  onProceedToPay?: () => void;
  onProceedToCounterToken?: () => void;
  onOpenPriceChart?: () => void;
  onBack?: () => void;
  pricingRules?: PricingRule[];
}) {
  const rangeError = validateRanges(current.ranges, current.pageCount);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reuploadInputRef = useRef<HTMLInputElement>(null);

  const shopPaymentMode = shop.payment_mode || "both";

  const [fullscreenTarget, setFullscreenTarget] = useState<{ docIndex: number; pageNum: number } | null>(null);

  const totalDocPages = useMemo(() => {
    return documents.reduce((sum, doc) => sum + (doc.pageCount || 1), 0);
  }, [documents]);

  const fallbackTotalPages = documents.reduce((sum, doc) => {
    const docPages = doc.ranges.reduce((acc, r) => {
      const start = Number(r.startPage) || 1;
      const end = Number(r.endPage) || start;
      const span = Math.max(0, end - start + 1);
      return acc + span * Math.max(1, Number(r.copies) || 1);
    }, 0);
    return sum + docPages;
  }, 0);

  const supportedPaperSizes = useMemo(() => {
    const activeSizes = new Set(
      (pricingRules || [])
        .filter((r) => r.is_active !== false && Number(r.price_per_page) > 0)
        .map((r) => String(r.paper_size || "").toLowerCase())
        .filter(Boolean),
    );
    return activeSizes.size > 0 ? activeSizes : new Set(["a4"]);
  }, [pricingRules]);

  const localFallbackEstimate = useMemo<Estimate | null>(() => {
    if (estimate || !pricingRules || pricingRules.length === 0 || documents.length === 0) return null;
    try {
      const instant = calculatePricing(documents.flatMap((d) => d.ranges), pricingRules, "customer_fee");
      return {
        total: instant.total,
        subtotal: instant.subtotal,
        platformFee: instant.platformFee,
        currency: "INR",
        totalPages: instant.totalPages,
        colorPages: instant.colorPages,
        blackAndWhitePages: instant.blackAndWhitePages,
      };
    } catch {
      return null;
    }
  }, [estimate, pricingRules, documents]);

  const effectiveEstimate = estimate ?? localFallbackEstimate;
  const stickyTotalPages = effectiveEstimate ? effectiveEstimate.totalPages : fallbackTotalPages;
  const displayTotalAmount = (effectiveEstimate ? effectiveEstimate.total : fallbackTotalPages * 5).toFixed(2);

  const requestsColorMode = documents.some((doc) => doc.ranges.some((r) => r.colorMode === "color"));
  const colorPrinterUnavailable = requestsColorMode && shop.color_printer_status !== "ready";
  const uncombinedImageDocuments = documents.filter(
    (d) =>
      !d.isCombinedSheet &&
      !d.filename.startsWith("multi-photo-sheet-") &&
      isRealImageDoc(d),
  );
  const hasMultipleImages = uncombinedImageDocuments.length >= 2;
  const hasAnyImages = uncombinedImageDocuments.length >= 1;
  const isImageDoc = isRealImageDoc(current);
  const isCurrentCombinedSheet = Boolean(current.isCombinedSheet || current.filename.startsWith("multi-photo-sheet-"));

  const [fullscreenClientPreviews, setFullscreenClientPreviews] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!fullscreenTarget) return;
    const targetDoc = documents[fullscreenTarget.docIndex] || current;
    if (!targetDoc) return;
    const docIsImage =
      isRealImageDoc(targetDoc) ||
      Boolean(targetDoc.isCombinedSheet || targetDoc.filename?.startsWith("multi-photo-sheet-"));
    if (docIsImage || !isLocalPdfFile(targetDoc.originalFile)) return;

    const docKey = targetDoc.id || `idx-${fullscreenTarget.docIndex}`;
    const cacheKey = `${docKey}:${fullscreenTarget.pageNum}:1400`;
    if (fullscreenClientPreviews[cacheKey]) return;

    let cancelled = false;
    void renderBrowserPdfPageDataUrl(targetDoc.originalFile, docKey, fullscreenTarget.pageNum, 1400).then((dataUrl) => {
      if (!cancelled && dataUrl) {
        setFullscreenClientPreviews((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: dataUrl }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fullscreenTarget, documents, current, fullscreenClientPreviews]);

  const closeFullscreenPreview = useCallback(() => {
    setFullscreenTarget(null);
  }, []);

  const openFullscreenPreview = useCallback((docIndex: number, pageNum: number) => {
    setFullscreenTarget({ docIndex, pageNum });
    if (typeof window !== "undefined") {
      window.history.pushState({ previewModal: true }, "");
    }
  }, []);

  useEffect(() => {
    if (!fullscreenTarget) return;

    const currentDoc = documents[fullscreenTarget.docIndex];
    const totalPages = currentDoc ? currentDoc.pageCount : 1;

    const handlePopState = () => {
      closeFullscreenPreview();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeFullscreenPreview();
      } else if (e.key === "ArrowLeft") {
        setFullscreenTarget((prev) => (prev && prev.pageNum > 1 ? { ...prev, pageNum: prev.pageNum - 1 } : prev));
      } else if (e.key === "ArrowRight") {
        setFullscreenTarget((prev) =>
          prev && prev.pageNum < totalPages ? { ...prev, pageNum: prev.pageNum + 1 } : prev,
        );
      }
    };

    window.addEventListener("popstate", handlePopState);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [fullscreenTarget, documents, closeFullscreenPreview]);

  return (
    <div className="space-y-2.5 sm:space-y-4 pb-24 sm:pb-0">
      {/* On-Screen Processing & Please Wait Banner */}
      {busy && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-300/80 bg-emerald-50/95 p-3 sm:p-3.5 text-xs text-emerald-950 font-medium shadow-xs animate-pulse">
          <LoaderCircle className="size-4.5 animate-spin text-emerald-700 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="font-bold text-emerald-900 text-xs sm:text-sm leading-tight">
              {uploadStatus || "Processing document... Please wait"}
            </p>
            <p className="text-emerald-800 text-[11px] sm:text-xs leading-tight mt-0.5">
              Please wait while your document updates before generating a token or paying.
            </p>
          </div>
        </div>
      )}

      {/* Offline Warnings */}
      {colorPrinterUnavailable ? (
        <Alert tone="warning" title="Color Printer Currently Offline">
          The shop&apos;s Color Printer is offline. Please change your document print mode to &quot;Black &amp;
          White&quot; to print immediately.
        </Alert>
      ) : null}

      {/* Rejected Files Banner with 1-Click Re-upload */}
      {rejectedFiles && rejectedFiles.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/95 p-3 sm:p-4 text-xs text-amber-950 shadow-xs space-y-2.5 animate-in fade-in duration-200">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="flex size-7 items-center justify-center rounded-xl bg-amber-200/80 text-amber-900 shrink-0 mt-0.5">
                <AlertTriangle className="size-4 text-amber-700" />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-amber-900 text-xs sm:text-sm">
                  {rejectedFiles.length === 1
                    ? "1 file could not be uploaded"
                    : `${rejectedFiles.length} files could not be uploaded`}
                </p>
                <div className="mt-1 space-y-1">
                  {rejectedFiles.map((rf, idx) => (
                    <p key={idx} className="text-[11px] sm:text-xs text-amber-900">
                      <strong className="underline decoration-amber-400">{rf.filename}</strong>: {rf.reason}
                    </p>
                  ))}
                </div>
              </div>
            </div>
            {onDismissRejectedFiles && (
              <button
                type="button"
                onClick={onDismissRejectedFiles}
                className="rounded-lg p-1 text-amber-700 hover:bg-amber-200/60 hover:text-amber-950 transition cursor-pointer"
                title="Dismiss notice"
              >
                <X className="size-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-200/80">
            <p className="text-[10.5px] sm:text-xs text-amber-800">
              Your other {documents.length} {documents.length === 1 ? "file is" : "files are"} ready for printing below.
            </p>
            <div className="flex items-center gap-2">
              <input
                ref={reuploadInputRef}
                className="sr-only"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.avif,.svg,.gif,.tif,.tiff,.doc,.docx,.odt,.rtf,.ppt,.pptx,.odp,.xls,.xlsx,.ods,.txt,.csv,.md"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) {
                    onAddMoreFiles(files);
                    onDismissRejectedFiles?.();
                  }
                  e.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => reuploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white shadow-2xs hover:bg-amber-700 active:scale-95 transition cursor-pointer"
              >
                <FileUp className="size-3.5" />
                <span>Re-upload / Replace</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Large Sheet Preview Carousel matching reference UI */}
      <LargeSheetPreviewCarousel
        documents={documents}
        activeDocument={activeDocument}
        setActiveDocument={setActiveDocument}
        orderId={orderId}
        accessToken={accessToken}
        onOpenFullscreen={openFullscreenPreview}
        onRemoveDocument={removeDocument}
        onBack={onBack}
      />

      {/* 1. Document Configuration Card (Below Preview) */}
      <Card className="p-3 sm:p-6 border-slate-200/80 bg-white shadow-lg shadow-slate-900/5 rounded-2xl sm:rounded-3xl">

        {/* MULTIPLE PHOTOS ON SAME PAGE FEATURE (DESKTOP/TABLET ONLY - HIDDEN ON MOBILE) */}
        {hasAnyImages && (
          <div className="hidden md:block mt-4 rounded-2xl border border-emerald-300/80 bg-gradient-to-br from-emerald-50/90 via-teal-50/40 to-emerald-50/70 p-4 sm:p-5 shadow-xs space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 sm:size-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
                  <LayoutGrid className="size-4 sm:size-5" />
                </div>
                <div>
                  <h3 className="text-xs sm:text-sm font-black text-emerald-950 flex items-center gap-2">
                    Multiple Photos on Same Page
                    <span className="rounded-full bg-emerald-600 text-white text-[9px] sm:text-[10px] font-black px-2 py-0.5">
                      Save Paper &amp; Cost
                    </span>
                  </h3>
                  <p className="text-[11px] text-emerald-800">
                    {hasMultipleImages
                      ? `Select a layout preset to fit your ${uncombinedImageDocuments.length} remaining uploaded photos onto 1 single A4 page.`
                      : "Select a layout preset to print multiple copies or passport photos onto 1 single A4 page."}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "grid-2-vert")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 transition active:scale-95 cursor-pointer"
              >
                <Sparkles className="size-3.5" />
                <span>Custom Sheet Editor</span>
              </button>
            </div>

            {/* Quick Layout Presets Selection Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
              {/* Preset 1: 2 Photos Stacked (ID Card Front & Back) */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "grid-2-vert")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">
                    2 Stacked (ID Card)
                  </span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    2 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">Top &amp; Bottom (Front &amp; Back)</p>
              </button>

              {/* Preset 2: 2 Photos Side-by-Side */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "grid-2-horiz")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">2 Side-by-Side</span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    2 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">Left &amp; Right columns</p>
              </button>

              {/* Preset 3: 4 Photos Grid (2x2) */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "grid-4")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">4 Photos (2×2)</span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    4 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">
                  {uncombinedImageDocuments.length >= 4 ? "Auto-fills 4 batch photos" : "4 equal quadrants"}
                </p>
              </button>

              {/* Preset 4: 6 Photos Grid (2x3) */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "grid-6")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">6 Photos (2×3)</span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    6 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">2 columns × 3 rows</p>
              </button>

              {/* Preset 5: 8 Photos Grid (2x4) */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "grid-8")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">8 Photos (2×4)</span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    8 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">2 columns × 4 rows</p>
              </button>

              {/* Preset 6: 8 Passports */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "passport-8")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">8 Passports</span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    8 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">Standard 3.5×4.5cm photos</p>
              </button>

              {/* Preset 7: 16 Passports */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "passport-16")}
                className="flex flex-col items-start rounded-xl border border-emerald-200/90 bg-white p-2.5 text-left transition hover:border-emerald-500 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">16 Passports</span>
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black px-1.5 py-0.2">
                    16 Slots
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">Full A4 passport sheet</p>
              </button>

              {/* Preset 8: Custom Canvas */}
              <button
                type="button"
                onClick={() => onOpenMultiImage(activeDocument, "custom")}
                className="flex flex-col items-start rounded-xl border border-dashed border-emerald-300 bg-white p-2.5 text-left transition hover:border-emerald-600 hover:shadow-xs hover:bg-emerald-50/60 active:scale-95 cursor-pointer group"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-900">Custom Layout</span>
                  <span className="rounded-md bg-slate-100 text-slate-700 text-[9px] font-bold px-1.5 py-0.2">
                    Freeform
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-1 line-clamp-1">Drag &amp; position freely</p>
              </button>
            </div>
          </div>
        )}

        {/* Active Document Details Box */}
        <div className="rounded-2xl bg-slate-50/80 border border-slate-200/80 p-2.5 sm:p-5 space-y-3 sm:space-y-4">
          {/* Header Row: Document Name & Details with Add Files Button */}
          <div className="flex items-center justify-between gap-2 pb-2 sm:pb-3 border-b border-slate-200/70">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {documents.length > 1 && (
                  <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-900 border border-emerald-200 shrink-0">
                    Doc #{activeDocument + 1} of {documents.length}
                  </span>
                )}
                <p className="font-bold text-slate-900 text-xs sm:text-base truncate max-w-[150px] xs:max-w-[200px] sm:max-w-[320px]" title={current.filename}>
                  {current.filename}
                </p>
                {isCurrentCombinedSheet && (
                  <span className="rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-1.5 py-0.2 border border-emerald-300 shrink-0">
                    Combined Sheet
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                <span>{(current.sizeBytes / 1024 / 1024).toFixed(2)} MB</span>
                <span>•</span>
                <span>
                  {current.pageCount} {current.pageCount === 1 ? "page" : "pages"} in original document
                </span>
              </p>
            </div>

            {/* Add Files Button beside document name */}
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                className="sr-only"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.avif,.svg,.gif,.tif,.tiff,.doc,.docx,.odt,.rtf,.ppt,.pptx,.odp,.xls,.xlsx,.ods,.txt,.csv,.md"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length > 0) {
                    onAddMoreFiles(files);
                  }
                  e.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                disabled={busy || documents.length >= 10}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/80 bg-emerald-50/80 px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-bold text-emerald-800 shadow-2xs hover:bg-emerald-100 hover:border-emerald-600 transition active:scale-95 cursor-pointer disabled:opacity-40"
              >
                <FilePlus className="size-3.5 text-emerald-600" />
                <span>Add files</span>
              </button>
            </div>
          </div>

          {/* Action Row: Prev/Next, Crop, Combine (persists even if already edited), and Delete */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
            <div className="flex items-center gap-1.5">
              {documents.length > 1 && (
                <div className="flex items-center gap-1 mr-1">
                  <button
                    type="button"
                    disabled={activeDocument === 0}
                    onClick={() => {
                      const prev = Math.max(0, activeDocument - 1);
                      setActiveDocument(prev);
                    }}
                    className="flex size-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition shadow-2xs cursor-pointer"
                    title="Previous file"
                  >
                    <ChevronLeft className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={activeDocument >= documents.length - 1}
                    onClick={() => {
                      const next = Math.min(documents.length - 1, activeDocument + 1);
                      setActiveDocument(next);
                    }}
                    className="flex size-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition shadow-2xs cursor-pointer"
                    title="Next file"
                  >
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              )}

              {/* Crop & Multi-Image Action Buttons */}
              {(isImageDoc || isCurrentCombinedSheet) && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenCropper(activeDocument)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 sm:px-3 py-1.5 text-xs font-bold text-emerald-800 shadow-2xs hover:bg-emerald-100 transition active:scale-95 cursor-pointer"
                  >
                    <Crop className="size-3.5 text-emerald-700" />
                    <span>Crop</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenMultiImage(activeDocument, "grid-2-vert")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-300 bg-blue-50 px-2.5 sm:px-3 py-1.5 text-xs font-bold text-blue-900 shadow-2xs hover:bg-blue-100 transition active:scale-95 cursor-pointer"
                  >
                    <LayoutGrid className="size-3.5 text-blue-700" />
                    <span>{isCurrentCombinedSheet ? "Combine / Add" : "Combine"}</span>
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              disabled={documents.length <= 1}
              onClick={() => removeDocument(activeDocument)}
              className="rounded-xl border border-slate-200 bg-white p-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition cursor-pointer"
              title="Remove this document"
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>

          {/* Page Ranges List */}
          {current.ranges.map((range, index) => {
            const startNum = Number(range.startPage) || 1;
            const endNum = Number(range.endPage) || startNum;
            const copiesNum = Number(range.copies) || 1;
            const pageSpan = Math.max(0, endNum - startNum + 1);
            const rangePrintedPages = pageSpan * copiesNum;
            const isColor = range.colorMode === "color";
            const isDoubleSided = range.sideMode === "double_sided";

            return (
              <div
                key={`${current.id}-${index}`}
                className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-2xs space-y-4"
              >
                {/* 1. From, To, Copies Stepper */}
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <label className="text-xs font-bold text-slate-700">
                    From Page
                    <input
                      className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-2 sm:px-3 text-center sm:text-left text-sm font-bold text-slate-900 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition"
                      min="1"
                      max={current.pageCount}
                      type="number"
                      placeholder="1"
                      value={range.startPage}
                      onChange={(event) => updateRange(index, "startPage", event.target.value)}
                      onBlur={() => {
                        if (!range.startPage || Number(range.startPage) < 1) {
                          updateRange(index, "startPage", 1);
                        }
                      }}
                    />
                  </label>

                  <label className="text-xs font-bold text-slate-700">
                    To Page
                    <input
                      className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-2 sm:px-3 text-center sm:text-left text-sm font-bold text-slate-900 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition"
                      min="1"
                      max={current.pageCount}
                      type="number"
                      placeholder={String(current.pageCount)}
                      value={range.endPage}
                      onChange={(event) => updateRange(index, "endPage", event.target.value)}
                      onBlur={() => {
                        if (!range.endPage || Number(range.endPage) < 1) {
                          updateRange(index, "endPage", current.pageCount);
                        }
                      }}
                    />
                  </label>

                  {/* Copies Stepper */}
                  <div className="text-xs font-bold text-slate-700">
                    <span>Copies</span>
                    <div className="mt-1 flex h-11 items-center rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
                      <button
                        type="button"
                        onClick={() => updateRange(index, "copies", Math.max(1, copiesNum - 1))}
                        disabled={copiesNum <= 1}
                        className="flex h-full w-9 sm:w-10 items-center justify-center bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-30 transition font-bold text-lg select-none cursor-pointer"
                      >
                        -
                      </button>
                      <input
                        className="h-full w-full min-w-0 border-0 text-center text-sm font-black text-slate-900 focus:ring-0 focus:outline-none"
                        min="1"
                        max="100"
                        type="number"
                        placeholder="1"
                        value={range.copies}
                        onChange={(event) => updateRange(index, "copies", event.target.value)}
                        onBlur={() => {
                          if (!range.copies || Number(range.copies) < 1) {
                            updateRange(index, "copies", 1);
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => updateRange(index, "copies", copiesNum + 1)}
                        className="flex h-full w-9 sm:w-10 items-center justify-center bg-slate-50 text-slate-700 hover:bg-slate-100 transition font-bold text-lg select-none cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. Tactile Color Mode Selector Cards */}
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">Print Color Mode</label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {/* B&W Card */}
                    <button
                      type="button"
                      onClick={() => updateRange(index, "colorMode", "black_and_white")}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer select-none",
                        !isColor
                          ? "border-slate-800 bg-slate-900 text-white shadow-md shadow-slate-900/15 ring-2 ring-slate-800/20"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                      )}
                    >
                      <div
                        className={cn(
                          "flex size-8 items-center justify-center rounded-lg shrink-0",
                          !isColor ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700",
                        )}
                      >
                        <FileText className="size-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">Black &amp; White</p>
                        <p className={cn("text-[10px] truncate", !isColor ? "text-slate-300" : "text-slate-400")}>
                          Standard text &amp; docs
                        </p>
                      </div>
                      {!isColor && <CheckCircle2 className="size-4 text-emerald-400 shrink-0" />}
                    </button>

                    {/* Color Card */}
                    <button
                      type="button"
                      disabled={shop.color_printer_status !== "ready"}
                      onClick={() => updateRange(index, "colorMode", "color")}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer select-none",
                        shop.color_printer_status !== "ready"
                          ? "opacity-50 border-slate-200 bg-slate-50 cursor-not-allowed"
                          : isColor
                            ? "border-emerald-600 bg-emerald-600 text-white shadow-md shadow-emerald-900/20 ring-2 ring-emerald-500/30"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
                      )}
                    >
                      <div
                        className={cn(
                          "flex size-8 items-center justify-center rounded-lg shrink-0",
                          isColor ? "bg-white/20 text-white" : "bg-emerald-50 text-emerald-600",
                        )}
                      >
                        <Palette className="size-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">Full Color</p>
                        <p className={cn("text-[10px] truncate", isColor ? "text-emerald-100" : "text-slate-400")}>
                          {shop.color_printer_status !== "ready" ? "Printer Offline" : "Vibrant photos & charts"}
                        </p>
                      </div>
                      {isColor && <CheckCircle2 className="size-4 text-amber-300 shrink-0" />}
                    </button>
                  </div>
                </div>

                {/* 3. Tactile Side / Duplex Mode Selector Cards (Only shown if shop allows double-sided printing) */}
                {shop.allow_double_sided !== false && (
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1.5">Paper Sides (Duplex)</label>
                    <div className="grid grid-cols-2 gap-2.5">
                      {/* Single Sided */}
                      <button
                        type="button"
                        onClick={() => updateRange(index, "sideMode", "single_sided")}
                        className={cn(
                          "flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer select-none",
                          !isDoubleSided
                            ? "border-emerald-600 bg-emerald-50/90 text-emerald-950 font-bold shadow-2xs ring-1 ring-emerald-500/30"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                        )}
                      >
                        <div className="flex size-7 items-center justify-center rounded-lg bg-white text-slate-700 shadow-2xs shrink-0">
                          <FileText className="size-3.5 text-emerald-600" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold truncate">1-Sided (Single)</p>
                          <p className="text-[10px] text-slate-500 truncate">Front only</p>
                        </div>
                      </button>

                      {/* Double Sided */}
                      <button
                        type="button"
                        onClick={() => updateRange(index, "sideMode", "double_sided")}
                        className={cn(
                          "flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all cursor-pointer select-none",
                          isDoubleSided
                            ? "border-emerald-600 bg-emerald-50/90 text-emerald-950 font-bold shadow-2xs ring-1 ring-emerald-500/30"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50",
                        )}
                      >
                        <div className="flex size-7 items-center justify-center rounded-lg bg-white text-slate-700 shadow-2xs shrink-0">
                          <Layers className="size-3.5 text-emerald-600" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold truncate">2-Sided (Duplex)</p>
                          <p className="text-[10px] text-slate-500 truncate">Both sides (Save paper)</p>
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {/* 4. Tactile Paper Size Chips */}
                {(() => {
                  const allPaperSizes = [
                    { id: "a4", label: "A4", sub: "Standard" },
                    { id: "a3", label: "A3", sub: "Large" },
                    { id: "letter", label: "Letter", sub: "8.5x11" },
                    { id: "legal", label: "Legal", sub: "8.5x14" },
                  ];
                  const visibleSizes = allPaperSizes.filter(
                    (ps) => supportedPaperSizes.has(ps.id) || range.paperSize === ps.id,
                  );
                  const gridColsClass =
                    visibleSizes.length <= 1
                      ? "grid-cols-1 max-w-[160px]"
                      : visibleSizes.length === 2
                        ? "grid-cols-2 max-w-[280px]"
                        : visibleSizes.length === 3
                          ? "grid-cols-3"
                          : "grid-cols-4";
                  return (
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1.5">Paper Size</label>
                      <div className={cn("grid gap-2", gridColsClass)}>
                        {visibleSizes.map((ps) => {
                          const supported = supportedPaperSizes.has(ps.id);
                          const active = range.paperSize === ps.id;
                          return (
                            <button
                              key={ps.id}
                              type="button"
                              disabled={!supported}
                              onClick={() => supported && updateRange(index, "paperSize", ps.id)}
                              className={cn(
                                "rounded-xl border py-2 px-1 text-center transition-all select-none",
                                !supported
                                  ? "border-slate-200 bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed"
                                  : active
                                    ? "border-slate-800 bg-slate-900 text-white font-bold shadow-xs cursor-pointer"
                                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer",
                              )}
                            >
                              <p className="text-xs font-bold">{ps.label}</p>
                              <p className={cn("text-[9px]", active ? "text-slate-300" : "text-slate-400")}>
                                {supported ? ps.sub : "Not priced"}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* Range Calculation Breakdown Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-600">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-bold text-slate-800">
                      {range.startPage === range.endPage
                        ? `Page ${range.startPage}`
                        : `Pages ${range.startPage}–${range.endPage}`}
                    </span>
                    <span>({pageSpan}p)</span>
                    <span className="font-bold text-emerald-700">
                      × {copiesNum} {copiesNum === 1 ? "copy" : "copies"}
                    </span>
                    <span>=</span>
                    <span className="rounded-lg bg-emerald-50 px-2.5 py-0.5 font-black text-emerald-800 border border-emerald-200 shadow-2xs">
                      {rangePrintedPages} Printed {rangePrintedPages === 1 ? "Page" : "Pages"}
                    </span>
                  </div>

                  {current.ranges.length > 1 && (
                    <button
                      type="button"
                      className="ml-auto rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 transition active:scale-95 cursor-pointer"
                      aria-label="Remove page range"
                      onClick={() => removeRange(index)}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {rangeError && (
            <p className="text-xs font-bold text-rose-600">{rangeError}</p>
          )}

          {/* Pehla Page Color 1-click Preset Card */}
          {current.pageCount >= 2 && current.ranges.length === 1 && (
            <button
              type="button"
              onClick={applyFirstPageColorPreset}
              className="w-full flex items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50/60 p-3.5 text-xs font-bold text-amber-950 hover:from-amber-100 hover:to-orange-100 transition active:scale-[0.99] cursor-pointer shadow-2xs"
            >
              <div className="flex items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-200/80 text-amber-900 shadow-inner">
                  <Palette className="size-4.5" />
                </div>
                <div className="text-left">
                  <div className="font-extrabold text-amber-950 text-sm">Pehla page color chahiye?</div>
                  <div className="text-[11px] text-amber-800 font-medium">
                    Page 1 Color + baaki saare Black &amp; White (Instant 1-Click Preset)
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-xl bg-amber-500 text-white px-3 py-1.5 text-xs font-black shadow-xs hover:bg-amber-600 transition">
                Apply Preset
              </span>
            </button>
          )}

          {current.pageCount >= 2 && (
            (() => {
              const lastRange = current.ranges[current.ranges.length - 1];
              const lastEnd = Number(lastRange?.endPage) || 0;
              const isAllCovered = lastEnd >= current.pageCount;
              const nextStart = Math.min(current.pageCount, lastEnd + 1);

              return (
                <button
                  type="button"
                  disabled={isAllCovered}
                  onClick={addRange}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-emerald-500 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Plus className="size-3.5 text-emerald-600" />
                  {isAllCovered
                    ? `All ${current.pageCount} pages covered`
                    : `Add Page Range (Pages ${nextStart}–${current.pageCount})`}
                </button>
              );
            })()
          )}
        </div>
      </Card>

      {/* Primary Action Buttons (Generate Token & Pay Online) */}
      <div className="pt-2 space-y-2.5">
        {/* If shop accepts both counter token and online payment */}
        {shopPaymentMode === "both" ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={!allValid || busy}
              onClick={onProceedToCounterToken}
              className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3.5 sm:py-4 text-sm sm:text-base font-bold text-white shadow-[0_4px_0_#047857,0_10px_20px_-2px_rgba(5,150,105,0.35)] hover:bg-emerald-700 active:bg-emerald-800 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
            >
              <Ticket className="size-4.5 shrink-0" />
              <span>Get Token · ₹{displayTotalAmount}</span>
            </button>

            <button
              type="button"
              disabled={!allValid || busy}
              onClick={onProceedToPay}
              className="flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 py-3.5 sm:py-4 text-sm sm:text-base font-bold text-white shadow-[0_4px_0_#0f172a,0_10px_20px_-2px_rgba(15,23,42,0.35)] hover:bg-slate-800 active:bg-slate-950 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
            >
              {busy ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" />
                  <span>Please wait · Processing...</span>
                </>
              ) : (
                <>
                  <CreditCard className="size-4.5 shrink-0" />
                  <span>Pay Online · ₹{displayTotalAmount}</span>
                </>
              )}
            </button>
          </div>
        ) : shopPaymentMode === "counter" ? (
          <button
            type="button"
            disabled={!allValid || busy}
            onClick={onProceedToCounterToken}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3.5 sm:py-4 text-sm sm:text-base font-bold text-white shadow-[0_4px_0_#047857,0_10px_20px_-2px_rgba(5,150,105,0.35)] hover:bg-emerald-700 active:bg-emerald-800 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
          >
            <Ticket className="size-5 shrink-0" />
            <span>Confirm &amp; Get Counter Token (₹{displayTotalAmount})</span>
            <ArrowRight className="size-4" />
          </button>
        ) : (
          <button
            type="button"
            disabled={!allValid || busy}
            onClick={onProceedToPay}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3.5 sm:py-4 text-sm sm:text-base font-bold text-white shadow-[0_4px_0_#047857,0_10px_20px_-2px_rgba(5,150,105,0.35)] hover:bg-emerald-700 active:bg-emerald-800 active:translate-y-0.5 active:shadow-none transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
          >
            {busy ? (
              <>
                <LoaderCircle className="size-4 animate-spin" />
                <span>Please wait · Processing...</span>
              </>
            ) : (
              <>
                <CreditCard className="size-5 shrink-0" />
                <span>Proceed to Pay ₹{displayTotalAmount} Online</span>
                <ArrowRight className="size-4" />
              </>
            )}
          </button>
        )}

        <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500 text-center pt-1">
          <ShieldCheck className="size-3.5 text-emerald-600 shrink-0" />
          <span>Instant counter pickup or auto-print after payment</span>
        </div>

        {onOpenPriceChart && (
          <div className="flex items-center justify-center pt-0.5">
            <button
              type="button"
              onClick={onOpenPriceChart}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline transition cursor-pointer"
            >
              <FileText className="size-3.5 text-emerald-600" />
              <span>See Price Chart</span>
            </button>
          </div>
        )}
      </div>

      {/* Mobile Floating Sticky Bottom Bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 sm:hidden border-t border-slate-200/90 bg-white/95 backdrop-blur-md p-2.5 pb-safe shadow-[0_-8px_24px_rgba(0,0,0,0.1)]">
        <div className="flex items-center gap-2">
          <div className="min-w-0 shrink-0 pr-1">
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              {stickyTotalPages} {stickyTotalPages === 1 ? "Page" : "Pages"}
            </p>
            <p className="text-sm font-black text-emerald-800 font-mono">₹{displayTotalAmount}</p>
          </div>

          {shopPaymentMode === "both" ? (
            <div className="flex flex-1 items-center gap-1.5 min-w-0">
              <button
                type="button"
                disabled={!allValid || busy}
                onClick={onProceedToCounterToken}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2.5 px-2 text-[11.5px] font-bold text-white shadow-xs active:scale-95 transition disabled:opacity-50 truncate min-h-[44px]"
              >
                <Ticket className="size-3.5 shrink-0" />
                <span className="truncate">Get Token</span>
              </button>
              <button
                type="button"
                disabled={!allValid || busy}
                onClick={onProceedToPay}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-slate-900 py-2.5 px-2 text-[11.5px] font-bold text-white shadow-xs active:scale-95 transition disabled:opacity-50 truncate min-h-[44px]"
              >
                {busy ? (
                  <>
                    <LoaderCircle className="size-3.5 animate-spin shrink-0" />
                    <span className="truncate">Please wait...</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="size-3.5 shrink-0" />
                    <span className="truncate">Pay Online</span>
                  </>
                )}
              </button>
            </div>
          ) : shopPaymentMode === "counter" ? (
            <button
              type="button"
              disabled={!allValid || busy}
              onClick={onProceedToCounterToken}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 px-3 text-xs font-bold text-white shadow-xs active:scale-95 transition disabled:opacity-50 min-h-[44px]"
            >
              <Ticket className="size-4 shrink-0" />
              <span>Get Token (₹{displayTotalAmount})</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!allValid || busy}
              onClick={onProceedToPay}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 px-3 text-xs font-bold text-white shadow-xs active:scale-95 transition disabled:opacity-50 min-h-[44px]"
            >
              {busy ? (
                <>
                  <LoaderCircle className="size-3.5 animate-spin shrink-0" />
                  <span>Please wait...</span>
                </>
              ) : (
                <>
                  <CreditCard className="size-4 shrink-0" />
                  <span>Pay Online (₹{displayTotalAmount})</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Fullscreen Page Inspector Modal on tap */}
      {fullscreenTarget !== null &&
        (() => {
          const targetDoc = documents[fullscreenTarget.docIndex] || current;
          const targetIncludedMap = new Map<number, { colorMode: string; sideMode: string; copies: number }>();
          if (targetDoc?.ranges) {
            targetDoc.ranges.forEach((r) => {
              const start = Number(r.startPage) || 1;
              const end = Number(r.endPage) || start;
              const copies = Number(r.copies) || 1;
              for (let p = Math.min(start, end); p <= Math.max(start, end); p++) {
                targetIncludedMap.set(p, {
                  colorMode: r.colorMode,
                  sideMode: r.sideMode ?? "single_sided",
                  copies,
                });
              }
            });
          }
          const targetTotalPages = targetDoc ? targetDoc.pageCount : 1;
          const targetDocPreviewUrl =
            targetDoc.previewUrl ||
            (orderId && accessToken
              ? `/api/customer/document-preview?documentId=${targetDoc.id}&orderId=${orderId}&token=${accessToken}`
              : "");
          const targetIsImage =
            isRealImageDoc(targetDoc) ||
            Boolean(targetDoc?.isCombinedSheet || targetDoc?.filename?.startsWith("multi-photo-sheet-"));
          const fullscreenPreviewSrc = resolveFullscreenPreviewUrl({
            documentId: targetDoc.id,
            previewUrl: targetDocPreviewUrl,
            pageNum: fullscreenTarget.pageNum,
            isImage: targetIsImage,
            orderId,
            accessToken,
          });
          const fullscreenLocalKey = `${targetDoc.id || `idx-${fullscreenTarget.docIndex}`}:${fullscreenTarget.pageNum}:1400`;
          const effectiveFullscreenSrc =
            (!targetIsImage && fullscreenClientPreviews[fullscreenLocalKey]) || fullscreenPreviewSrc;
          const config = targetIncludedMap.get(fullscreenTarget.pageNum);
          const isColor = config?.colorMode === "color";
          const isDuplex = config?.sideMode === "double_sided";

          return (
            <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-200">
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 text-slate-900 shadow-xs">
                <button
                  type="button"
                  onClick={closeFullscreenPreview}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 transition cursor-pointer"
                >
                  <ArrowLeft className="size-3.5" />
                  Back
                </button>
                <div className="text-center min-w-0 px-2">
                  <span className="block text-xs font-extrabold text-slate-900 truncate max-w-[180px] sm:max-w-xs">
                    {targetDoc.filename}
                  </span>
                  <span className="text-[11px] text-slate-500 font-medium">
                    Page {fullscreenTarget.pageNum} of {targetTotalPages}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={closeFullscreenPreview}
                  className="flex size-7 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 transition"
                  aria-label="Close preview"
                >
                  <X className="size-4" />
                </button>
              </div>

              <div className="relative flex flex-1 items-center justify-center overflow-auto p-4 select-none bg-slate-100/90">
                <div className="relative flex max-h-[80vh] w-auto max-w-[90vw] items-center justify-center rounded-2xl bg-white p-2 shadow-2xl border border-slate-800/10">
                  {effectiveFullscreenSrc ? (
                    <LazyPreviewImage
                      src={effectiveFullscreenSrc}
                      alt={`Page ${fullscreenTarget.pageNum}`}
                      isImage={targetIsImage}
                      className="max-h-[75vh] w-auto max-w-full object-contain rounded-lg"
                      style={isColor ? undefined : { filter: "grayscale(100%) contrast(1.1) brightness(0.96)" }}
                      fallback={
                        <div className="flex flex-col items-center justify-center p-12 text-center text-slate-400 space-y-2">
                          <FileText className="size-16 text-slate-300" />
                          <p className="text-sm font-bold text-slate-700">Page {fullscreenTarget.pageNum}</p>
                          <p className="text-xs text-slate-400">
                            {isColor ? "Full Color" : "Black & White"} · {isDuplex ? "2-Sided" : "1-Sided"}
                          </p>
                        </div>
                      }
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center p-12 text-center text-slate-400 space-y-2">
                      <FileText className="size-16 text-slate-300" />
                      <p className="text-sm font-bold text-slate-700">Page {fullscreenTarget.pageNum}</p>
                      <p className="text-xs text-slate-400">
                        {isColor ? "Full Color" : "Black & White"} · {isDuplex ? "2-Sided" : "1-Sided"}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-800/60 bg-slate-950/80 px-4 py-3 text-white backdrop-blur-md">
                <button
                  type="button"
                  disabled={fullscreenTarget.pageNum <= 1}
                  onClick={() =>
                    setFullscreenTarget((p) => (p && p.pageNum > 1 ? { ...p, pageNum: p.pageNum - 1 } : p))
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
                >
                  <ChevronLeft className="size-3.5" />
                  Prev
                </button>
                <span className="text-[11px] text-slate-400">
                  Page {fullscreenTarget.pageNum} of {targetTotalPages}
                </span>
                <button
                  type="button"
                  disabled={fullscreenTarget.pageNum >= targetTotalPages}
                  onClick={() =>
                    setFullscreenTarget((p) =>
                      p && p.pageNum < targetTotalPages ? { ...p, pageNum: p.pageNum + 1 } : p,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
                >
                  Next
                  <ChevronRight className="size-3.5" />
                </button>
              </div>
            </div>
          );
        })()}
    </div>
  );
}

const TURBO_PRINT_FACTS = [
  {
    tag: "ZERO-DELAY PRINT ENGINE",
    text: "The shop's local engine is pre-caching your document into high-speed memory right now. When approved at counter, printing kicks off in 0.0 seconds!",
  },
  {
    tag: "HIGH-SPEED PRINTING",
    text: "Modern laser printers use polygon mirror scanners spinning at over 30,000 RPM to draw your pages with microsecond precision!",
  },
  {
    tag: "CAMPUS HACK",
    text: "Printing a project report? Use 'Pehla page color chahiye?' to print the cover page in vibrant color while keeping body pages low-cost B&W!",
  },
  {
    tag: "SAVE PAPER & TREES",
    text: "Selecting double-sided printing saves up to 50% paper, cuts report weight in half, and is better for the planet!",
  },
  {
    tag: "SCREENSHOT READY",
    text: "Once your token appears, take a quick screenshot so you can flash it at the counter even without mobile internet!",
  },
  {
    tag: "HISTORICAL FACT",
    text: "The word 'paper' comes from the ancient Egyptian 'papyrus', but true papermaking was invented in 105 AD by Cai Lun in China!",
  },
  {
    tag: "INSTANT ROLLER HEAT",
    text: "Laser printers use ceramic fuser rollers heated to 200°C to permanently melt toner polymer particles directly into the paper fibers!",
  },
  {
    tag: "NO MORE WAITING",
    text: "Printiva eliminates the pen-and-paper queue: your exact pages and settings are securely transmitted directly to the physical tray!",
  },
];



const MINIMAL_STEPS = [
  { label: "Validating", text: "Verifying document parameters..." },
  { label: "Calibrating", text: "Calibrating print layouts & paper settings..." },
  { label: "Connecting", text: "Connecting to counter terminal..." },
  { label: "Allocating", text: "Allocating priority queue token..." },
  { label: "Ready", text: "Token allocated. Ready for pickup." },
];

function ModernMinimalTokenProcessingStage({
  shop,
  documents,
  estimate,
  activeStepIndex,
  progressPercent,
  submissionError,
  onRetry,
  onBackToConfigure,
}: {
  shop: PublicShop;
  documents: CustomerDocument[];
  estimate: Estimate | null;
  activeStepIndex: number;
  progressPercent: number;
  factIndex?: number;
  submissionError: string | null;
  onRetry: () => void;
  onBackToConfigure?: () => void;
}) {
  const currentStep = MINIMAL_STEPS[Math.min(activeStepIndex, MINIMAL_STEPS.length - 1)] || MINIMAL_STEPS[0];
  const totalPagesCount = estimate?.totalPages ?? documents.reduce((sum, d) => sum + (d.pageCount || 1), 0);
  const totalAmountStr = estimate ? `₹${estimate.total.toFixed(2)}` : "—";

  return (
    <Card className="overflow-hidden border border-line/90 bg-white p-6 sm:p-9 shadow-xs rounded-3xl animate-in fade-in duration-200 relative text-center">
      {/* Centered Breathing Icon Container */}
      <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-brand-200/80 bg-brand-50/70 text-brand-700 shadow-2xs">
        <Printer className="size-6 stroke-[1.75] text-brand-700 animate-pulse" />
      </div>

      {/* Headline & Subhead */}
      <div className="mt-4">
        <h2 className="text-xl sm:text-2xl font-bold text-ink tracking-tight">
          Reserving Your Counter Token...
        </h2>
        <p className="mt-1 text-xs sm:text-sm text-muted max-w-sm mx-auto">
          Connecting with <b className="text-ink font-semibold">{shop.name}</b> for instant counter pickup.
        </p>
      </div>

      {/* Progress Bar & Stage Status */}
      <div className="max-w-sm mx-auto mt-6 space-y-2">
        <div className="h-2 w-full overflow-hidden rounded-full bg-brand-50 border border-brand-100 p-0.5 shadow-2xs">
          <div
            className="h-full rounded-full bg-gradient-to-r from-brand-600 to-brand-700 transition-all duration-500 ease-out shadow-xs"
            style={{ width: `${Math.min(100, Math.max(6, progressPercent))}%` }}
          />
        </div>
        <div className="flex justify-between items-center text-xs font-mono">
          <span className="text-brand-900 font-medium">{currentStep.text}</span>
          <span className="font-bold text-brand-800">{Math.min(100, Math.round(progressPercent))}%</span>
        </div>
      </div>

      {/* Clean Metadata Receipt Footer */}
      <div className="pt-4 mt-6 border-t border-line/70 text-xs font-mono text-muted flex items-center justify-center gap-2 sm:gap-3">
        <span>{documents.length} {documents.length === 1 ? "file" : "files"}</span>
        <span>•</span>
        <span>{totalPagesCount} pages</span>
        <span>•</span>
        <span className="font-semibold text-brand-950">{totalAmountStr}</span>
      </div>

      {/* Error Notice with Retry / Back buttons if submission failed */}
      {submissionError && (
        <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-left text-xs space-y-3">
          <div className="flex items-start gap-2.5 text-rose-900">
            <AlertCircle className="size-4.5 shrink-0 text-rose-600 mt-0.5" />
            <div>
              <p className="font-bold text-rose-950">Token Generation Paused</p>
              <p className="text-rose-800 mt-0.5 font-medium">{submissionError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 pt-2 border-t border-rose-200/70">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-brand-800 transition cursor-pointer"
            >
              <RefreshCw className="size-3.5" />
              <span>Retry Token Generation</span>
            </button>
            {onBackToConfigure && (
              <button
                type="button"
                onClick={onBackToConfigure}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-brand-50/60 transition cursor-pointer"
              >
                <ArrowLeft className="size-3.5" />
                <span>Back to Settings</span>
              </button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

// Alias for backwards compatibility
const BlinkitOrderProcessingStage = ModernMinimalTokenProcessingStage;

function CounterTokenStep({
  tokenDetails,
  setTokenDetails,
  shop,
  orderId,
  accessToken,
  documents,
  estimate,
  setEstimate,
  onReset,
  onBackToConfigure,
}: {
  tokenDetails: TokenDetails | null;
  setTokenDetails?: (details: TokenDetails | null) => void;
  shop: PublicShop;
  orderId: string;
  accessToken: string | null;
  documents: CustomerDocument[];
  estimate?: Estimate | null;
  setEstimate?: (est: Estimate) => void;
  onReset: () => void;
  onBackToConfigure?: () => void;
}) {
  const [activeStageIndex, setActiveStageIndex] = useState(0);
  const [progressPercent, setProgressPercent] = useState(15);
  const [factIndex, setFactIndex] = useState(0);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(() => {
    return tokenDetails
      ? Math.max(0, Math.floor((new Date(tokenDetails.expiresAt).getTime() - Date.now()) / 1000))
      : 3600;
  });
  const [orderStatus, setOrderStatus] = useState<string>("awaiting_payment");
  const [jobStatuses, setJobStatuses] = useState<Array<{ id: string; status: string; failureReason?: string | null }>>([]);
  const [copied, setCopied] = useState(false);

  // Execute submission and animate milestones smoothly
  const executeSubmission = useCallback(async () => {
    if (!orderId || !accessToken) return;
    setSubmissionError(null);
    setActiveStageIndex(0);
    setProgressPercent(16);
    const startTime = Date.now();

    const t1 = setTimeout(() => {
      setActiveStageIndex(1);
      setProgressPercent(40);
    }, 550);

    const t2 = setTimeout(() => {
      setActiveStageIndex(2);
      setProgressPercent(65);
    }, 1150);

    const t3 = setTimeout(() => {
      setActiveStageIndex(3);
      setProgressPercent(88);
    }, 1750);

    try {
      // 1. Refresh estimate if needed
      const response = await fetch("/api/customer/estimate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopIdentifier: shop.public_id,
          accessToken,
          configurations: documents.map(({ id, ranges }) => ({ orderId, documentId: id, ranges })),
        }),
      });
      const estimateRes = await safeFetchJson<Estimate>(response);
      if (estimateRes.ok && estimateRes.data && setEstimate) {
        setEstimate(estimateRes.data);
      }

      // 2. Submit counter order
      const counterRes = await fetch("/api/customer/counter-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shopIdentifier: shop.public_id,
          accessToken,
          configurations: documents.map(({ id, ranges }) => ({ orderId, documentId: id, ranges })),
        }),
      });
      const counterData = await safeFetchJson<TokenDetails>(counterRes);
      if (!counterData.ok || !counterData.data) {
        throw new Error(counterData.error || "Could not generate counter token. Please try again.");
      }

      // Signal desktop agent (if reachable locally) to begin immediate pre-caching
      try {
        fetch("http://127.0.0.1:4321/api/precache-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId }),
          mode: "cors",
        }).catch(() => {});
      } catch {}

      const tokenResult = counterData.data;

      // Ensure minimum animated sequence duration (~2600ms) so user gets the full cool experience
      const elapsed = Date.now() - startTime;
      const remainingDelay = Math.max(0, 2600 - elapsed);
      if (remainingDelay > 0) {
        await new Promise((r) => setTimeout(r, remainingDelay));
      }

      // Final step: Assigning token
      setActiveStageIndex(4);
      setProgressPercent(100);

      // Trigger subtle celebratory haptic feedback if available
      try {
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate([35, 50, 90]);
        }
      } catch {}

      // Short 450ms celebration pause to show 100% checkmark
      await new Promise((r) => setTimeout(r, 450));

      saveTokenToStorage({
        tokenNumber: tokenResult.tokenNumber,
        publicOrderId: tokenResult.publicOrderId,
        orderId,
        accessToken: accessToken || "",
        shopIdentifier: shop.public_id,
        shopName: shop.name,
        totalAmount: tokenResult.totalAmount,
        totalPages: tokenResult.totalPages,
        colorPages: tokenResult.colorPages,
        blackAndWhitePages: tokenResult.blackAndWhitePages,
        createdAt: new Date().toISOString(),
        expiresAt: tokenResult.expiresAt,
        documentNames: documents.map((d) => d.filename),
      });

      if (setTokenDetails) {
        setTokenDetails(tokenResult);
      }
    } catch (err) {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      const msg = err instanceof Error ? err.message : "Could not assign counter token. Please try again.";
      setSubmissionError(msg);
    }
  }, [orderId, accessToken, shop.public_id, shop.name, documents, setEstimate, setTokenDetails]);

  useEffect(() => {
    if (tokenDetails) return;
    const timer = setTimeout(() => {
      void executeSubmission();
    }, 0);
    return () => clearTimeout(timer);
  }, [tokenDetails, executeSubmission]);

  useEffect(() => {
    if (tokenDetails) return;
    const factTimer = setInterval(() => {
      setFactIndex((prev) => (prev + 1) % TURBO_PRINT_FACTS.length);
    }, 2400);
    return () => clearInterval(factTimer);
  }, [tokenDetails]);

  const isCompleted =
    orderStatus === "completed" || (jobStatuses.length > 0 && jobStatuses.every((j) => j.status === "completed"));
  const isCancelled = orderStatus === "cancelled";
  const isFailed =
    orderStatus === "failed" ||
    (!isCompleted && !isCancelled && jobStatuses.length > 0 && jobStatuses.every((j) => j.status === "failed"));
  const isPrinting =
    !isCancelled &&
    !isFailed &&
    (orderStatus === "paid" || orderStatus === "printing" || orderStatus === "partially_printed");
  const firstFailureReason = jobStatuses.find((j) => j.failureReason)?.failureReason || null;

  // Auto scroll up to ensure token card is fully in view
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  // Live countdown timer for 1-hour validity (stops when printed/completed/cancelled/failed)
  useEffect(() => {
    if (!tokenDetails || isCompleted || isCancelled || isFailed) {
      return;
    }
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.floor((new Date(tokenDetails.expiresAt).getTime() - Date.now()) / 1000));
      setRemainingSeconds(remaining);
    }, 1000);
    return () => clearInterval(timer);
  }, [tokenDetails, isCompleted, isCancelled, isFailed]);

  // Real-time status polling (pauses when backgrounded; skips legacy restored tokens without UUID)
  useEffect(() => {
    const isUuidOrder = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId);
    if (!tokenDetails || !isUuidOrder) return;
    const controller = new AbortController();
    const refresh = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      try {
        const response = await fetch(
          `/api/payment/status?orderId=${encodeURIComponent(orderId)}&accessToken=${encodeURIComponent(accessToken || "")}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted) return;
        setJobStatuses(data.printJobs || []);
        if (data.order && setTokenDetails && tokenDetails) {
          const nextAmount = Number(data.order.totalAmount ?? tokenDetails.totalAmount);
          const nextPages = Number(data.order.totalPages ?? tokenDetails.totalPages);
          const nextColor = Number(data.order.colorPages ?? tokenDetails.colorPages);
          const nextBw = Number(data.order.blackAndWhitePages ?? tokenDetails.blackAndWhitePages);
          if (
            nextAmount !== tokenDetails.totalAmount ||
            nextPages !== tokenDetails.totalPages ||
            nextColor !== tokenDetails.colorPages ||
            nextBw !== tokenDetails.blackAndWhitePages
          ) {
            setTokenDetails({
              ...tokenDetails,
              totalAmount: nextAmount,
              totalPages: nextPages,
              colorPages: nextColor,
              blackAndWhitePages: nextBw,
            });
          }
        }
        if (data.payment?.isVerified || data.order?.status === "paid") {
          setOrderStatus("paid");
        } else if (data.order?.status) {
          setOrderStatus(data.order.status);
        }
      } catch {
        // Polling retry
      }
    };
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 8000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [tokenDetails, setTokenDetails, orderId, accessToken]);

  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const formattedCountdown = `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
  const isExpired = remainingSeconds <= 0 && orderStatus === "awaiting_payment";

  const handleCopyToken = () => {
    if (tokenDetails && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(String(tokenDetails.tokenNumber));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  // IF PROCESSING IS NOT DONE: DO NOT SHOW TOKEN NUMBER BEFORE PROCESSING!
  if (!tokenDetails) {
    return (
      <BlinkitOrderProcessingStage
        shop={shop}
        documents={documents}
        estimate={estimate || null}
        activeStepIndex={activeStageIndex}
        progressPercent={progressPercent}
        factIndex={factIndex}
        submissionError={submissionError}
        onRetry={executeSubmission}
        onBackToConfigure={onBackToConfigure}
      />
    );
  }

  return (
    <Card className="overflow-hidden border-emerald-200 bg-white p-4 sm:p-8 shadow-xl rounded-3xl">
      {/* 1. SCREENSHOT PROMPT BANNER */}
      <div className="rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50 p-3.5 sm:p-5 text-amber-950 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex size-10 sm:size-11 shrink-0 items-center justify-center rounded-2xl bg-amber-200/80 text-amber-900 shadow-inner">
            <Camera className="size-5 sm:size-6" />
          </div>
          <div>
            <p className="text-xs sm:text-base font-black tracking-tight text-amber-950">
              Please take a screenshot of your token number!
            </p>
            <p className="text-[11px] sm:text-xs text-amber-800 leading-snug sm:leading-relaxed mt-0.5">
              Take a screenshot now or save Token <b>#{tokenDetails.tokenNumber}</b> to show at the counter.
            </p>
          </div>
        </div>
      </div>

      {/* 2. MASSIVE TOKEN NUMBER CARD */}
      <div className="mt-4 sm:mt-6 rounded-2xl sm:rounded-3xl border border-emerald-300/80 bg-white p-4 sm:p-8 text-center shadow-md">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-0.5 text-[11px] sm:text-xs font-bold text-emerald-800">
            <Ticket className="size-3.5" /> PAY AT COUNTER TOKEN
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] sm:text-[11px] font-bold text-emerald-800">
            <CheckCircle2 className="size-3.5 text-emerald-600 shrink-0" />
            <span>Processing Done · Instant Print Ready</span>
          </div>
        </div>

        <div className="mt-3 sm:mt-4">
          <span className="text-[10px] sm:text-xs font-bold uppercase tracking-widest text-slate-400">
            Your Token Number
          </span>
          <div className="mt-0.5 text-5xl sm:text-7xl font-black tracking-tight text-emerald-700 font-mono">
            #{tokenDetails.tokenNumber}
          </div>
        </div>

        {/* Total pages to be printed clearly below token number */}
        <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs sm:text-sm font-extrabold text-emerald-900 border border-emerald-200">
          <Printer className="size-3.5 sm:size-4 text-emerald-700 shrink-0" />
          <span>
            {tokenDetails.totalPages} Pages to print ({tokenDetails.blackAndWhitePages} B&amp;W,{" "}
            {tokenDetails.colorPages} Color)
          </span>
        </div>

        {/* Amount to pay */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-center gap-2 text-slate-600 text-xs sm:text-sm">
          <span>Pay at Counter:</span>
          <b className="text-xl sm:text-2xl font-black text-slate-900 font-mono">
            ₹{tokenDetails.totalAmount.toFixed(2)}
          </b>
        </div>

        {/* Copy Token Button */}
        <div className="mt-3.5">
          <button
            type="button"
            onClick={handleCopyToken}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300 transition active:scale-95 cursor-pointer"
          >
            {copied ? (
              <>
                <CheckCircle2 className="size-3.5 text-emerald-600" />
                Copied Token #{tokenDetails.tokenNumber}!
              </>
            ) : (
              <>
                <Ticket className="size-3.5 text-emerald-600" />
                Copy Token Number
              </>
            )}
          </button>
        </div>
      </div>

      {/* 3. VALIDITY COUNTDOWN & LIVE STATUS */}
      <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
        {/* Countdown Box */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            {isCompleted ? (
              <>
                <CheckCircle2 className="size-3.5 text-emerald-600" />
                <span className="font-bold text-emerald-800">Job Finished</span>
              </>
            ) : isCancelled ? (
              <span className="font-bold text-rose-700">Order Cancelled</span>
            ) : isFailed ? (
              <span className="font-bold text-rose-700">Print Issue</span>
            ) : (
              <>
                <Clock3 className="size-3.5 text-emerald-600" />
                <span className="font-bold">Token Validity</span>
              </>
            )}
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            {isCompleted ? (
              <span className="font-mono text-xl sm:text-2xl font-black text-emerald-700 inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-5 text-emerald-600 inline" />
                <span>Printed</span>
              </span>
            ) : isCancelled ? (
              <span className="font-mono text-xl sm:text-2xl font-black text-rose-700">Cancelled</span>
            ) : isFailed ? (
              <span className="font-mono text-xl sm:text-2xl font-black text-rose-700">Failed</span>
            ) : (
              <>
                <span
                  className={cn(
                    "font-mono text-xl sm:text-2xl font-black",
                    remainingSeconds < 300 ? "text-rose-600" : "text-slate-900",
                  )}
                >
                  {isExpired ? "Expired" : formattedCountdown}
                </span>
                <span className="text-[11px] text-slate-500">{isExpired ? "" : "left (1 hr validity)"}</span>
              </>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 leading-snug">
            {isCompleted
              ? "All pages have been physically printed. Collect your printout at the counter."
              : isCancelled
                ? "This counter order was cancelled by the shop or timed out."
                : isFailed
                  ? firstFailureReason || "Printer encountered an error. Check with the counter."
                  : isExpired
                    ? "Token expired. Please submit a new request."
                    : "Show token to the shopkeeper before expiry."}
          </p>
        </div>

        {/* Live Status Box */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 sm:p-4 shadow-2xs">
          <span className="text-xs font-bold text-slate-500">Queue Status</span>
          <div className="mt-1.5">
            {isCompleted ? (
              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-emerald-700">
                <CheckCircle2 className="size-4 shrink-0" /> Printed &amp; Ready!
              </span>
            ) : isCancelled ? (
              <span className="text-xs sm:text-sm font-bold text-rose-700">Cancelled at Counter</span>
            ) : isFailed ? (
              <span className="text-xs sm:text-sm font-bold text-rose-700">Print Failed</span>
            ) : isPrinting ? (
              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-emerald-600">
                <LoaderCircle className="size-4 animate-spin shrink-0" /> Approved! Printing now...
              </span>
            ) : isExpired ? (
              <span className="text-xs sm:text-sm font-bold text-rose-600">Expired</span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-amber-700">
                <span className="size-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
                Waiting for Shopkeeper
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 leading-snug">
            {isCompleted
              ? "Ready! Collect printed sheets from counter."
              : isCancelled
                ? "You can start a fresh print order anytime."
                : isFailed
                  ? firstFailureReason || "Ask the shopkeeper to retry or start a 1-click reprint."
                  : isPrinting
                    ? "Shop owner approved token; printing in progress."
                    : `Shopkeeper will verify Token #${tokenDetails.tokenNumber} & print.`}
          </p>
        </div>
      </div>

      {/* 4. ORDER SUMMARY & INSTRUCTIONS */}
      <div className="mt-4 rounded-2xl border border-slate-200/80 bg-white p-3.5 sm:p-5 text-xs text-slate-600 space-y-1.5 shadow-2xs">
        <div className="flex items-center justify-between py-0.5">
          <span>Order ID</span>
          <span className="font-mono font-bold text-slate-900">#{tokenDetails.publicOrderId}</span>
        </div>
        <div className="flex items-center justify-between py-0.5">
          <span>Shop</span>
          <span className="font-semibold text-slate-900 truncate max-w-[60%]">{shop.name}</span>
        </div>
        <div className="flex items-center justify-between py-0.5">
          <span>Files</span>
          <span className="font-semibold text-slate-900">
            {documents.length} File{documents.length === 1 ? "" : "s"} ({tokenDetails.totalPages} Pages)
          </span>
        </div>
      </div>

      {/* Actions: Track, Receipt, Reprint & New Order */}
      <div className="mt-4 sm:mt-6 flex flex-wrap items-center gap-2.5">
        <Link
          href={`/track?id=${encodeURIComponent(tokenDetails.publicOrderId)}`}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-slate-800 transition"
        >
          <ExternalLink className="size-3.5" />
          <span>Track Order</span>
        </Link>
        <button
          type="button"
          onClick={() =>
            downloadOrPrintGstReceipt({
              publicOrderId: tokenDetails.publicOrderId,
              shopName: shop.name,
              paymentMode: "counter",
              tokenNumber: tokenDetails.tokenNumber,
              paymentStatus: isCompleted || isPrinting ? "Paid at Counter" : "Pay at Counter",
              totalAmount: tokenDetails.totalAmount,
              subtotal: estimate?.subtotal ?? null,
              platformFee: estimate?.platformFee ?? null,
              totalPages: tokenDetails.totalPages,
              colorPages: tokenDetails.colorPages,
              blackAndWhitePages: tokenDetails.blackAndWhitePages,
              documents: documents.map((d) => ({ filename: d.filename, pageCount: d.pageCount })),
            })
          }
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-xs hover:bg-slate-50 hover:border-emerald-400 transition cursor-pointer"
        >
          <FileText className="size-3.5 text-emerald-600" />
          <span>GST Receipt</span>
        </button>
        {orderStatus === "awaiting_payment" &&
        !isExpired &&
        !isCompleted &&
        !isCancelled &&
        !isPrinting &&
        documents.length > 0 &&
        accessToken &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId) &&
        onBackToConfigure ? (
          <button
            type="button"
            onClick={() => {
              setTokenDetails?.(null);
              onBackToConfigure();
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900 shadow-xs hover:bg-amber-100 transition cursor-pointer"
          >
            <SlidersHorizontal className="size-3.5" />
            <span>Edit Settings</span>
          </button>
        ) : null}
        {/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId) && accessToken ? (
          <ReprintOrderButton orderId={orderId} publicOrderId={tokenDetails.publicOrderId} accessToken={accessToken} />
        ) : null}
        <button
          type="button"
          onClick={onReset}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 shadow-xs hover:bg-slate-50 hover:border-emerald-500 transition active:scale-95 cursor-pointer"
        >
          <RotateCcw className="size-3.5" />
          Print Another Document
        </button>
      </div>
    </Card>
  );
}

interface RazorpayCheckoutResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutFailure {
  error: {
    code: string;
    description: string;
    source: string;
    step: string;
    reason: string;
  };
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  order_id: string;
  handler: (response: RazorpayCheckoutResponse) => void;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
  };
  modal?: {
    ondismiss?: () => void;
  };
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(false);
      return;
    }
    if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function PaymentStep({
  orderId,
  accessToken,
  shop,
  identifier,
  estimate,
  documents,
  onReset,
}: {
  orderId: string;
  accessToken: string | null;
  shop: PublicShop;
  identifier: string;
  estimate: Estimate;
  documents: CustomerDocument[];
  onReset: () => void;
}) {
  const [paymentStatus, setPaymentStatus] = useState<
    "idle" | "creating_order" | "checkout_open" | "verifying" | "verified" | "failed"
  >("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isTestMode, setIsTestMode] = useState(false);
  const [verifiedDetails, setVerifiedDetails] = useState<{
    paymentId?: string;
    publicOrderId?: string;
    tokenNumber?: number | null;
    amount?: number;
    currency?: string;
  } | null>(null);

  const [jobStatuses, setJobStatuses] = useState<Array<{ id: string; status: string; failureReason?: string }>>([]);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      try {
        const response = await fetch(
          `/api/payment/status?orderId=${encodeURIComponent(orderId)}&accessToken=${encodeURIComponent(accessToken || "")}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted) return;
        setJobStatuses(data.printJobs || []);
        if (data.payment?.isVerified) {
          setPaymentStatus("verified");
          setErrorMessage(null);
          setVerifiedDetails((prev) => ({
            publicOrderId: data.order.publicId,
            tokenNumber: data.order.tokenNumber ?? prev?.tokenNumber ?? null,
            paymentId: data.payment.providerPaymentId,
          }));
        }
      } catch {
        /* Poll again without changing confirmed payment state. */
      }
    };
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 5000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [orderId, accessToken]);

  const initiatePayment = useCallback(async () => {
    setErrorMessage(null);
    setPaymentStatus("creating_order");

    try {
      // 1. Create server-side Razorpay Order
      const response = await fetch("/api/payment/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          shopIdentifier: identifier,
          accessToken,
          paymentMode: "razorpay",
        }),
      });

      const createRes = await safeFetchJson<{
        alreadyPaid?: boolean;
        publicOrderId?: string;
        tokenNumber?: number | null;
        amount?: number;
        amountRupees?: number;
        currency?: string;
        keyId?: string;
        razorpayOrderId?: string;
        isTestMode?: boolean;
        verified?: boolean;
        paymentId?: string;
        error?: string;
      }>(response);

      const orderData = createRes.data;
      if (!orderData) throw new Error(createRes.error || "Empty payment response");

      if (!createRes.ok) {
        if (orderData.alreadyPaid) {
          setPaymentStatus("verified");
          setVerifiedDetails({
            publicOrderId: orderData.publicOrderId || orderId.slice(0, 8),
            tokenNumber: orderData.tokenNumber ?? null,
            amount: estimate.total,
            currency: "INR",
          });
          return;
        }
        throw new Error(createRes.error || orderData.error || "Failed to initiate payment order.");
      }

      if (orderData.verified || orderData.alreadyPaid) {
        setPaymentStatus("verified");
        setVerifiedDetails({
          publicOrderId: orderData.publicOrderId || orderId.slice(0, 8),
          tokenNumber: orderData.tokenNumber ?? null,
          paymentId: orderData.paymentId || `payment_${orderId.slice(0, 8)}`,
          amount: orderData.amountRupees || orderData.amount || estimate.total,
          currency: orderData.currency || "INR",
        });
        return;
      }

      setIsTestMode(Boolean(orderData.isTestMode));

      // 2. Load Razorpay Checkout SDK
      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded || !orderData.keyId || typeof orderData.amount !== "number" || !orderData.razorpayOrderId) {
        throw new Error("Razorpay checkout SDK could not load. Check your internet connection and retry.");
      }

      const RazorpayConstructor = (
        window as unknown as {
          Razorpay: new (options: RazorpayCheckoutOptions) => {
            open: () => void;
            on: (event: string, handler: (data: RazorpayCheckoutFailure) => void) => void;
          };
        }
      ).Razorpay;

      if (!RazorpayConstructor) throw new Error("Razorpay checkout is unavailable. Please retry.");

      // 3. Open Razorpay Checkout modal
      const options: RazorpayCheckoutOptions = {
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency || "INR",
        name: shop.name,
        description: `Print Order #${orderData.publicOrderId || orderId.slice(0, 8)}`,
        order_id: orderData.razorpayOrderId,
        theme: {
          color: "#0f766e",
        },
        handler: async (paymentResponse: RazorpayCheckoutResponse) => {
          setPaymentStatus("verifying");
          try {
            const verifyRes = await fetch("/api/payment/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId,
                razorpayOrderId: paymentResponse.razorpay_order_id,
                razorpayPaymentId: paymentResponse.razorpay_payment_id,
                razorpaySignature: paymentResponse.razorpay_signature,
                accessToken,
              }),
            });

            const verifyResData = await safeFetchJson<{
              verified?: boolean;
              error?: string;
              paymentId?: string;
              publicOrderId?: string;
              tokenNumber?: number | null;
              amount?: number;
              currency?: string;
            }>(verifyRes);
            const verifyData = verifyResData.data || {};
            if (!verifyResData.ok || !verifyData.verified) {
              throw new Error(verifyResData.error || verifyData.error || "Payment signature verification failed.");
            }

            setPaymentStatus("verified");
            setVerifiedDetails({
              paymentId: verifyData.paymentId,
              publicOrderId: verifyData.publicOrderId,
              tokenNumber: verifyData.tokenNumber ?? null,
              amount: verifyData.amount,
              currency: verifyData.currency,
            });
          } catch (verifyError) {
            setPaymentStatus("failed");
            let msg = verifyError instanceof Error ? verifyError.message : "Payment verification failed.";
            if (msg.includes("Unexpected end of JSON input")) {
              msg = "Payment verification response error. Please try again.";
            }
            setErrorMessage(msg);
          }
        },
        modal: {
          ondismiss: () => {
            setPaymentStatus("failed");
            setErrorMessage("Payment was cancelled. Click retry when ready.");
          },
        },
      };

      const rzpInstance = new RazorpayConstructor(options);

      rzpInstance.on("payment.failed", (response: RazorpayCheckoutFailure) => {
        setPaymentStatus("failed");
        setErrorMessage(response.error?.description || "Payment failed. Please try again.");
      });

      setPaymentStatus("checkout_open");
      rzpInstance.open();
    } catch (err) {
      setPaymentStatus("failed");
      let msg = err instanceof Error ? err.message : "Could not initiate payment.";
      if (msg.includes("Unexpected end of JSON input")) {
        msg = "Payment service communication error. Please try again.";
      }
      setErrorMessage(msg);
    }
  }, [orderId, identifier, accessToken, estimate.total, shop.name]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void initiatePayment();
  }, [initiatePayment]);

  if (paymentStatus === "verified") {
    return (
      <Card className="border-emerald-200 bg-emerald-50/40 p-6 sm:p-8 shadow-xl">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 shadow-inner">
          <CheckCircle2 className="size-9" />
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-2xl font-extrabold text-brand-950">Payment Confirmed &amp; Queued!</h2>
          <Badge tone="success">PAYMENT VERIFIED</Badge>
        </div>
        <p className="mt-2 text-sm leading-6 text-muted">
          Your payment of <b className="text-brand-950">₹{estimate.total.toFixed(2)}</b> was received via Razorpay. Your
          print job is queued for automatic printing at <b className="text-brand-950">{shop.name}</b>.
        </p>

        <div className="mt-6 divide-y divide-emerald-100 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
          {verifiedDetails?.tokenNumber ? (
            <div className="flex items-center justify-between py-2.5 text-xs">
              <span className="font-bold uppercase tracking-wider text-emerald-800">Pickup Token</span>
              <span className="rounded-lg bg-emerald-100 border border-emerald-300 px-3 py-1 font-mono text-lg font-black text-emerald-800">
                #{verifiedDetails.tokenNumber}
              </span>
            </div>
          ) : null}
          <div className="flex items-center justify-between py-2 text-xs">
            <span className="text-muted">Order ID</span>
            <span className="font-mono font-bold text-brand-950">
              #{verifiedDetails?.publicOrderId || orderId.slice(0, 8)}
            </span>
          </div>
          {verifiedDetails?.paymentId ? (
            <div className="flex items-center justify-between py-2 text-xs">
              <span className="text-muted">Razorpay Payment ID</span>
              <span className="font-mono font-semibold text-brand-950">{verifiedDetails.paymentId}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between py-2 text-xs">
            <span className="text-muted">Files &amp; Pages</span>
            <span className="font-semibold text-brand-950">
              {documents.length} File{documents.length === 1 ? "" : "s"} · {estimate.totalPages} Pages
            </span>
          </div>
          <div className="flex items-center justify-between py-2 text-xs">
            <span className="text-muted">Auto-Print Status</span>
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
              <Printer className="size-3.5" /> Waiting for the Windows agent
            </span>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {jobStatuses.map((job) => (
            <p key={job.id} className="rounded-lg border border-emerald-200 bg-white p-3 text-sm">
              Job #{job.id.slice(0, 8)}:{" "}
              <b>
                {job.status === "print_submitted"
                  ? "Submitted to Windows; paper output unconfirmed"
                  : job.status === "completed"
                    ? "Printed (confirmed)"
                    : job.status.replaceAll("_", " ")}
              </b>
              {job.failureReason && <span className="block text-red-700">{job.failureReason}</span>}
            </p>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Link
            href={`/track?id=${encodeURIComponent(verifiedDetails?.publicOrderId || orderId)}`}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-slate-800 transition"
          >
            <ExternalLink className="size-3.5" />
            <span>Track Live</span>
          </Link>
          <button
            type="button"
            onClick={() =>
              downloadOrPrintGstReceipt({
                publicOrderId: verifiedDetails?.publicOrderId || orderId.slice(0, 8),
                shopName: shop.name,
                paymentMode: "online",
                tokenNumber: verifiedDetails?.tokenNumber ?? undefined,
                paymentTxnId: verifiedDetails?.paymentId,
                paymentStatus: "Verified",
                totalAmount: estimate.total,
                subtotal: estimate.subtotal ?? null,
                platformFee: estimate.platformFee ?? null,
                totalPages: estimate.totalPages,
                colorPages: estimate.colorPages,
                blackAndWhitePages: estimate.blackAndWhitePages,
                documents: documents.map((d) => ({ filename: d.filename, pageCount: d.pageCount })),
              })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3.5 py-2.5 text-xs font-bold text-emerald-800 shadow-xs hover:bg-emerald-50 transition cursor-pointer"
          >
            <FileText className="size-3.5" />
            <span>GST Receipt</span>
          </button>
          {accessToken ? (
            <ReprintOrderButton
              orderId={orderId}
              publicOrderId={verifiedDetails?.publicOrderId}
              accessToken={accessToken}
            />
          ) : null}
          <Button variant="primary" onClick={onReset}>
            <RotateCcw className="size-4" />
            Print Another Document
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6 sm:p-8">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-100 text-brand-700 shadow-inner">
        <CreditCard className="size-7" />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-brand-950">Complete Payment</h2>
        {isTestMode ? <Badge tone="warning">TEST MODE</Badge> : null}
      </div>

      {errorMessage ? (
        <Alert className="mt-4" tone="error">
          {errorMessage}
        </Alert>
      ) : null}

      <div className="mt-6 rounded-2xl border border-line bg-brand-50/50 p-5">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">Shop Name</span>
          <span className="font-bold text-brand-950">{shop.name}</span>
        </div>
        <div className="mt-2 flex items-center justify-between text-sm">
          <span className="text-muted">Total Pages</span>
          <span className="font-bold text-brand-950">
            {estimate.totalPages} pages ({estimate.blackAndWhitePages} B&amp;W, {estimate.colorPages} Color)
          </span>
        </div>
        {typeof estimate.platformFee === "number" && estimate.platformFee > 0 ? (
          <>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="text-muted">Print Subtotal</span>
              <span className="font-semibold text-brand-950">
                ₹{(estimate.subtotal ?? estimate.total - estimate.platformFee).toFixed(2)}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="text-muted">
                Platform Convenience Fee ({estimate.totalPages <= 5 ? "≤ 5 pages" : "6+ pages"})
              </span>
              <span className="font-semibold text-emerald-800">+ ₹{estimate.platformFee.toFixed(2)}</span>
            </div>
          </>
        ) : null}
        <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-3">
          <span className="text-base font-bold text-brand-950">Total Amount</span>
          <span className="text-2xl font-black text-brand-800">₹{estimate.total.toFixed(2)}</span>
        </div>
      </div>

      <div className="mt-6">
        <Button
          variant="primary"
          className="w-full text-base py-4 font-bold shadow-xl shadow-brand-900/15 cursor-pointer"
          loading={paymentStatus === "creating_order" || paymentStatus === "verifying"}
          onClick={() => void initiatePayment()}
        >
          {paymentStatus === "creating_order" ? (
            <>
              <LoaderCircle className="size-5 animate-spin" />
              Opening Razorpay Checkout...
            </>
          ) : paymentStatus === "verifying" ? (
            <>
              <LoaderCircle className="size-5 animate-spin" />
              Verifying Razorpay Payment...
            </>
          ) : paymentStatus === "failed" ? (
            <>
              <RotateCcw className="size-5" />
              Retry Razorpay (₹{estimate.total.toFixed(2)})
            </>
          ) : (
            <>
              <CreditCard className="size-5" />
              Pay with Razorpay ₹{estimate.total.toFixed(2)}
            </>
          )}
        </Button>
      </div>

      <div className="mt-4 flex items-center justify-center gap-2 text-xs text-muted">
        <ShieldCheck className="size-4 text-emerald-600" />
        <span>Secured by Razorpay · 256-Bit SSL Encrypted Payment</span>
      </div>
    </Card>
  );
}

function RecentTokensModal({
  isOpen,
  onClose,
  tokens,
  onSelectToken,
}: {
  isOpen: boolean;
  onClose: () => void;
  tokens: StoredToken[];
  onSelectToken: (token: StoredToken) => void;
}) {
  const [now] = useState(() => Date.now());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeTokens = tokens.filter((t) => new Date(t.expiresAt).getTime() > now);
  const pastTokens = tokens.filter((t) => new Date(t.expiresAt).getTime() <= now);

  const handleCopy = (t: StoredToken, e: React.MouseEvent) => {
    e.stopPropagation();
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(String(t.tokenNumber));
      setCopiedId(t.publicOrderId);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  const handleDelete = (publicOrderId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    removeTokenFromStorage(publicOrderId);
  };

  const handleClearAll = () => {
    if (window.confirm("Clear all saved token history from this browser?")) {
      clearAllStoredTokens();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
              <History className="size-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">Print History &amp; Saved Tokens</h3>
              <p className="text-[11px] sm:text-xs text-slate-500">Stored in your browser for quick counter access</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Modal Body / Token List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 max-h-[60vh]">
          {tokens.length === 0 ? (
            <div className="py-12 text-center text-slate-500">
              <Ticket className="mx-auto size-10 text-slate-300 mb-2" />
              <p className="text-sm font-semibold text-slate-700">No print tokens found in this browser</p>
              <p className="text-xs text-slate-400 mt-1">
                Generated tokens will be saved here automatically for 1+ hour.
              </p>
            </div>
          ) : (
            <>
              {/* Active Tokens Section */}
              {activeTokens.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-emerald-800 uppercase tracking-wider px-1">
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                      Active Tokens ({activeTokens.length})
                    </span>
                    <span className="text-[10px] font-normal lowercase text-slate-400">valid for 1 hour</span>
                  </div>

                  {activeTokens.map((token) => {
                    const minsRemaining = Math.max(1, Math.round((new Date(token.expiresAt).getTime() - now) / 60000));
                    const isCopied = copiedId === token.publicOrderId;

                    return (
                      <div
                        key={token.publicOrderId}
                        className="group relative rounded-2xl border-2 border-emerald-300 bg-emerald-50/40 p-4 transition shadow-xs hover:shadow-md"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="flex size-14 items-center justify-center rounded-2xl bg-emerald-600 text-white font-mono font-black text-2xl shadow-md shadow-emerald-900/15">
                              #{token.tokenNumber}
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                                  <Clock3 className="size-3" />
                                  {minsRemaining}m left
                                </span>
                                <span className="text-[11px] text-slate-400">Order #{token.publicOrderId}</span>
                              </div>
                              <p className="font-bold text-slate-900 text-sm mt-0.5 flex items-center gap-1">
                                <Store className="size-3.5 text-emerald-600 shrink-0" />
                                <span className="truncate max-w-[180px]">{token.shopName}</span>
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {token.totalPages} pages · ₹{token.totalAmount.toFixed(2)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => handleCopy(token, e)}
                              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:border-emerald-500 hover:text-emerald-700 hover:bg-emerald-50 transition active:scale-95 cursor-pointer"
                              title="Copy Token Number"
                            >
                              {isCopied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleDelete(token.publicOrderId, e)}
                              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 hover:border-rose-300 transition active:scale-95 cursor-pointer"
                              title="Delete from history"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        </div>

                        {token.documentNames && token.documentNames.length > 0 && (
                          <p className="mt-2 text-[11px] text-slate-500 truncate border-t border-emerald-200/60 pt-2 inline-flex items-center gap-1 w-full">
                            <FileText className="size-3 text-slate-400 shrink-0" />
                            <span className="truncate">{token.documentNames.join(", ")}</span>
                          </p>
                        )}

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectToken(token)}
                            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 transition active:scale-98 cursor-pointer"
                          >
                            <span>Open Token Screen</span>
                            <ArrowRight className="size-3.5" />
                          </button>
                          {token.orderId && token.accessToken ? (
                            <ReprintOrderButton
                              orderId={token.orderId}
                              publicOrderId={token.publicOrderId}
                              accessToken={token.accessToken}
                              label="Reprint"
                              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50 transition cursor-pointer"
                            />
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Past / Expired Tokens Section */}
              {pastTokens.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-500 uppercase tracking-wider px-1 pt-2">
                    Previous History ({pastTokens.length})
                  </div>

                  {pastTokens.map((token) => {
                    const isCopied = copiedId === token.publicOrderId;
                    const dateStr = token.createdAt
                      ? new Date(token.createdAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "Past order";

                    return (
                      <div
                        key={token.publicOrderId}
                        className="group flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs transition hover:bg-white hover:border-slate-300"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-200 text-slate-700 font-mono font-bold text-lg">
                            #{token.tokenNumber}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-800 truncate max-w-[150px] sm:max-w-xs">
                                {token.shopName}
                              </span>
                              <span className="rounded-md bg-slate-200/80 px-1.5 py-0.2 text-[9px] font-bold text-slate-600 uppercase">
                                Expired
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {dateStr} · {token.totalPages}p · ₹{token.totalAmount.toFixed(2)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => handleCopy(token, e)}
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:text-emerald-700 hover:border-emerald-300 transition active:scale-95 cursor-pointer"
                            title="Copy Token Number"
                          >
                            {isCopied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectToken(token)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 transition active:scale-95 cursor-pointer"
                          >
                            <span>View</span>
                            <ExternalLink className="size-3 text-slate-400" />
                          </button>
                          {token.orderId && token.accessToken ? (
                            <ReprintOrderButton
                              orderId={token.orderId}
                              publicOrderId={token.publicOrderId}
                              accessToken={token.accessToken}
                              label="Reprint"
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 transition active:scale-95 cursor-pointer"
                            />
                          ) : null}
                          <button
                            type="button"
                            onClick={(e) => handleDelete(token.publicOrderId, e)}
                            className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Modal Footer */}
        {tokens.length > 0 && (
          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-5 py-3 sm:px-6">
            <button
              type="button"
              onClick={handleClearAll}
              className="text-xs font-semibold text-rose-600 hover:text-rose-700 transition cursor-pointer"
            >
              Clear all history
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer shadow-2xs"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PriceChartModal({
  isOpen,
  onClose,
  shopName,
  pricingRules,
}: {
  isOpen: boolean;
  onClose: () => void;
  shopName: string;
  pricingRules: PricingRule[];
}) {
  const [filterMode, setFilterMode] = useState<"all" | "black_and_white" | "color">("all");

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const bwRules = pricingRules.filter((r) => r.color_mode === "black_and_white");
  const colorRules = pricingRules.filter((r) => r.color_mode === "color");

  const displayedRules =
    filterMode === "black_and_white"
      ? bwRules
      : filterMode === "color"
        ? colorRules
        : pricingRules;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-4 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Navigation & Back Button */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 sm:px-6 sm:py-3.5 bg-slate-50/80">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50 hover:border-slate-300 transition active:scale-95 cursor-pointer shadow-2xs"
            title="Go back to document"
          >
            <ArrowLeft className="size-4 text-emerald-600" />
            <span>Go Back</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 transition cursor-pointer"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Modal Header */}
        <div className="px-5 pt-4 pb-2 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 font-bold shrink-0">
              <FileText className="size-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-slate-900 truncate">Price Chart &amp; Rates</h3>
              <p className="text-xs text-slate-500 truncate">Official volume printing rates for <b>{shopName}</b></p>
            </div>
          </div>

          {/* Filter Pills */}
          <div className="mt-3.5 flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className={cn(
                "flex-1 py-1.5 text-xs font-bold rounded-lg transition text-center cursor-pointer",
                filterMode === "all" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600 hover:text-slate-900",
              )}
            >
              All Rates ({pricingRules.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("black_and_white")}
              className={cn(
                "flex-1 py-1.5 text-xs font-bold rounded-lg transition text-center cursor-pointer inline-flex items-center justify-center gap-1.5",
                filterMode === "black_and_white" ? "bg-white text-emerald-800 shadow-2xs" : "text-slate-600 hover:text-slate-900",
              )}
            >
              <FileText className="size-3 text-slate-500" />
              <span>B&amp;W ({bwRules.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("color")}
              className={cn(
                "flex-1 py-1.5 text-xs font-bold rounded-lg transition text-center cursor-pointer inline-flex items-center justify-center gap-1.5",
                filterMode === "color" ? "bg-white text-amber-900 shadow-2xs" : "text-slate-600 hover:text-slate-900",
              )}
            >
              <Palette className="size-3 text-amber-600" />
              <span>Color ({colorRules.length})</span>
            </button>
          </div>
        </div>

        {/* Slabs List (Scrollable) */}
        <div className="flex-1 overflow-y-auto px-5 py-3 sm:px-6 space-y-2 max-h-[50vh]">
          {displayedRules.length > 0 ? (
            displayedRules.map((rule, idx) => {
              const isColor = rule.color_mode === "color";
              const isDuplex = rule.side_mode === "double_sided";
              const isVolume = rule.min_pages > 1;
              return (
                <div
                  key={`${rule.color_mode}-${rule.paper_size}-${rule.side_mode}-${rule.min_pages}-${rule.max_pages}-${idx}`}
                  className="flex items-center justify-between rounded-2xl border border-slate-200/90 bg-white p-3 shadow-2xs hover:border-emerald-300 transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={cn(
                        "flex size-9 items-center justify-center rounded-xl font-bold text-sm shrink-0",
                        isColor ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-800",
                      )}
                    >
                      {isColor ? <Palette className="size-4 text-amber-700" /> : <FileText className="size-4 text-slate-600" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 uppercase">
                          {rule.paper_size} · {isColor ? "Color" : "B&W"}
                        </span>
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {isDuplex ? "2-Sided" : "1-Sided"}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Pages: <span className="font-semibold text-slate-700">{rule.min_pages}–{rule.max_pages ?? "∞"}</span>
                        {isVolume && <span className="ml-1 text-emerald-700 font-bold">(Volume discount)</span>}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0 pl-2">
                    <span className="text-sm font-black font-mono text-emerald-700">
                      ₹{Number(rule.price_per_page).toFixed(2)}
                    </span>
                    <span className="text-[10px] text-slate-400 block font-medium">/ page</span>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="py-10 text-center text-slate-500">
              <FileText className="size-8 mx-auto text-slate-300 mb-2" />
              <p className="text-xs font-bold text-slate-700">No custom rate slabs found.</p>
              <p className="text-[11px] text-slate-400 mt-0.5">Standard shop rates apply at counter.</p>
            </div>
          )}
        </div>

        {/* Modal Bottom Go Back Button */}
        <div className="border-t border-slate-100 bg-slate-50/80 p-3.5 sm:px-6 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3 text-sm font-bold text-white shadow-sm shadow-emerald-900/20 hover:bg-emerald-700 active:scale-[0.99] transition cursor-pointer min-h-[46px]"
          >
            <ArrowLeft className="size-4" />
            <span>Go Back to Printing</span>
          </button>
        </div>
      </div>
    </div>
  );
}
