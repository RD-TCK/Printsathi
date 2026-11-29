"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * Handles client-side recovery links (such as Supabase implicit hash tokens `#access_token=...`
 * or query codes landing directly on `/reset-password`) and notifies the user if no active
 * recovery session exists.
 */
export function ResetPasswordSessionSync() {
  const router = useRouter();
  const [status, setStatus] = useState<"checking" | "missing">("checking");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function syncRecoverySession() {
      const search = new URLSearchParams(window.location.search);
      const code = search.get("code");
      const tokenHash = search.get("token_hash");
      const type = search.get("type");

      if (code || (tokenHash && type)) {
        search.set("next", "/reset-password");
        window.location.replace(`/auth/callback?${search.toString()}`);
        return;
      }

      const hashRaw = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
      const hashParams = new URLSearchParams(hashRaw);
      const hashError = hashParams.get("error_description") || hashParams.get("error");
      if (hashError) {
        if (!cancelled) {
          setErrorMsg(hashError);
          setStatus("missing");
        }
        return;
      }

      const accessToken = hashParams.get("access_token");
      const refreshToken = hashParams.get("refresh_token");
      if (accessToken && refreshToken) {
        const supabase = createSupabaseBrowserClient();
        if (supabase) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (!error) {
            window.history.replaceState(null, "", "/reset-password");
            router.refresh();
            return;
          }
          if (!cancelled) {
            setErrorMsg(error.message || "Unable to verify password reset link.");
          }
        }
      }

      if (!cancelled) {
        setStatus("missing");
      }
    }

    void syncRecoverySession();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (status === "checking") {
    return (
      <div className="py-4 text-center text-sm text-muted">
        Verifying your password reset session...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Alert tone="error">
        {errorMsg || "Your password reset link is missing, expired, or has already been used. Please request a new reset link."}
      </Alert>
      <Link
        href="/forgot-password"
        className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm flex items-center justify-center transition"
      >
        Request a new reset link
      </Link>
    </div>
  );
}
