import { z } from "zod";

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().optional(),
});

export const publicEnv = publicSchema.parse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || undefined,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || undefined,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
  NEXT_PUBLIC_RAZORPAY_KEY_ID: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID,
});

export function hasSupabaseConfig() {
  return Boolean(publicEnv.NEXT_PUBLIC_SUPABASE_URL && publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

const serverRazorpaySchema = z.object({
  RAZORPAY_KEY_ID: z.string().min(1),
  RAZORPAY_KEY_SECRET: z.string().min(1),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
});

export function getRazorpayServerEnv() {
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!keyId || !keySecret || !/^rzp_(test|live)_[a-zA-Z0-9]+$/.test(keyId) || /your_|placeholder/i.test(keySecret)) {
    return null;
  }

  const parsed = serverRazorpaySchema.safeParse({
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
  });

  if (!parsed.success) {
    return null;
  }

  return {
    keyId: parsed.data.RAZORPAY_KEY_ID,
    keySecret: parsed.data.RAZORPAY_KEY_SECRET,
    webhookSecret: parsed.data.RAZORPAY_WEBHOOK_SECRET || "",
    isTestMode: parsed.data.RAZORPAY_KEY_ID.startsWith("rzp_test_"),
  };
}

export function getAgentDownloadUrl(versionTag?: string | null): string {
  const cleanTag = versionTag?.trim();
  if (cleanTag && /^v\d+\.\d+\.\d+$/.test(cleanTag)) {
    return `https://github.com/RD-TCK/Printsathi/releases/download/${cleanTag}/PrintivaAgent.exe`;
  }
  const envUrl = process.env.AGENT_DOWNLOAD_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/PrintSaathiAgent\.exe/gi, "PrintivaAgent.exe");
  }
  return "https://github.com/RD-TCK/Printsathi/releases/latest/download/PrintivaAgent.exe";
}

export function getAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  const isLocalConfigured = Boolean(configured && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configured));

  if (configured && !isLocalConfigured) {
    return configured;
  }
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    return "https://www.printiva.co.in";
  }
  return configured || "http://localhost:3000";
}

/**
 * Resolves the active request origin (preferring forwarded host/proto behind Vercel/proxies)
 * so auth redirects stay on the exact host the user initiated the request from.
 */
export function resolveOriginFromHeaders(headersList: { get(name: string): string | null }): string {
  const rawHost = headersList.get("x-forwarded-host") || headersList.get("host");
  const host = rawHost?.split(",")[0]?.trim();
  if (!host || host.includes("0.0.0.0")) {
    return getAppUrl();
  }

  const rawProto = headersList.get("x-forwarded-proto");
  const isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host);
  const proto = rawProto?.split(",")[0]?.trim() || (isLocalHost ? "http" : "https");
  return `${proto}://${host}`;
}
