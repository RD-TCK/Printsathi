import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { publicEnv, resolveOriginFromHeaders } from "@/lib/env";
import { ensureShopForUser } from "@/lib/ensure-shop";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = resolveOriginFromHeaders(request.headers);
  const code = searchParams.get("code");
  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  // Only same-origin paths: "@evil.com" or "//evil.com" appended to the origin would leave the site.
  const requestedNext = searchParams.get("next") || "";
  const next = /^\/(?![/\\])/.test(requestedNext) ? requestedNext : "/shop";
  const isRecovery = next === "/reset-password" || type === "recovery";
  const failurePath = isRecovery ? "/forgot-password" : "/login";

  // If Supabase returned an error in query parameters (e.g., otp_expired)
  const errorDescription = searchParams.get("error_description") || searchParams.get("error");
  if (errorDescription) {
    return NextResponse.redirect(`${origin}${failurePath}?error=${encodeURIComponent(errorDescription)}`);
  }

  if (!publicEnv.NEXT_PUBLIC_SUPABASE_URL || !publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return NextResponse.redirect(`${origin}${failurePath}?error=Authentication+service+not+configured.`);
  }

  const cookieStore = await cookies();
  const pendingCookies: Array<{ name: string; value: string; options: CookieOptions }> = [];
  const isHttps = origin.startsWith("https://");

  const supabase = createServerClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookieOptions: {
      maxAge: 60 * 60 * 24 * 365,
      path: "/",
      sameSite: "lax",
      secure: isHttps,
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach((cookie) => {
          pendingCookies.push(cookie);
          try {
            cookieStore.set(cookie.name, cookie.value, {
              ...cookie.options,
              maxAge: 60 * 60 * 24 * 365,
              path: "/",
              sameSite: "lax",
              secure: isHttps,
            });
          } catch {
            // Route Handler redirect response will also carry pendingCookies below.
          }
        });
      },
    },
  });

  let sessionSuccess = false;
  let failureReason = "";

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      sessionSuccess = true;
    } else {
      failureReason = error.message;
    }
  } else if (token_hash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash, type });
    if (!error) {
      sessionSuccess = true;
    } else {
      failureReason = error.message;
    }
  }

  if (sessionSuccess) {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user?.user_metadata?.shop_name) {
        await ensureShopForUser(supabase, user);
      }
    } catch {
      // Non-blocking
    }

    const response = NextResponse.redirect(`${origin}${next}`);
    for (const { name, value, options } of pendingCookies) {
      response.cookies.set(name, value, {
        ...options,
        maxAge: 60 * 60 * 24 * 365,
        path: "/",
        sameSite: "lax",
        secure: isHttps,
      });
    }
    return response;
  }

  const lowerReason = failureReason.toLowerCase();
  const friendlyMessage = isRecovery
    ? lowerReason.includes("code verifier")
      ? "Reset link must be opened in the same browser where you requested it. Please request a fresh reset link below."
      : "Reset link is invalid or has expired. Please request a new password reset link."
    : "Invalid or expired authentication link. Please sign in directly.";

  return NextResponse.redirect(`${origin}${failurePath}?error=${encodeURIComponent(friendlyMessage)}`);
}
