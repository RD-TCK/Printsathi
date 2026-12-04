import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Public order tracking endpoint — returns only safe, non-sensitive fields.
 * No auth required; customers can check status by order public_id.
 * Never exposes: shop owner details, pricing rules, agent info, customer PII.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim().replace(/^#+/, "");

  if (!id || !/^[a-zA-Z0-9-]{4,80}$/.test(id)) {
    return NextResponse.json({ error: "Missing order id." }, { status: 400 });
  }

  // Use admin client to look up by public_id (no customer auth required for tracking)
  const adminClient = createSupabaseAdminClient();
  const client = adminClient ?? (await createSupabaseServerClient());
  if (!client) return NextResponse.json({ error: "Service unavailable." }, { status: 503 });

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  let query = client
    .from("orders")
    .select(
      `
      id,
      public_id,
      status,
      total_amount,
      total_pages,
      color_pages,
      black_and_white_pages,
      payment_mode,
      token_number,
      expires_at,
      created_at,
      shops ( name, public_id ),
      payments ( status, provider, provider_payment_id ),
      print_jobs (
        id,
        status,
        failure_reason,
        total_pages,
        documents ( original_filename )
      )
    `,
    );
  query = isUuid ? query.eq("id", id) : query.ilike("public_id", id);
  const { data: order } = await query.maybeSingle();

  if (!order) {
    return NextResponse.json({ found: false });
  }

  const payment = Array.isArray(order.payments) ? order.payments[0] : order.payments;
  const shop = Array.isArray(order.shops) ? order.shops[0] : order.shops;
  const jobs = Array.isArray(order.print_jobs) ? order.print_jobs : [];
  const expiresAtDate = order.expires_at ? new Date(order.expires_at) : null;
  const isPaidOrDone = ["paid", "completed", "partially_printed", "printing"].includes(order.status);
  const isExpired =
    !isPaidOrDone &&
    order.status !== "cancelled" &&
    (order.status === "expired" || (expiresAtDate ? expiresAtDate.getTime() <= Date.now() : false));

  // Return only safe public fields — no customer PII, no shop owner details
  return NextResponse.json({
    publicId: order.public_id || order.id.slice(0, 8).toUpperCase(),
    status: isExpired ? "expired" : order.status,
    isExpired,
    shopName: (shop as { name?: string } | null)?.name || "Printiva Shop",
    shopPublicId: (shop as { public_id?: string } | null)?.public_id || null,
    totalAmount: Number(order.total_amount),
    totalPages: order.total_pages,
    colorPages: order.color_pages ?? 0,
    blackAndWhitePages: order.black_and_white_pages ?? order.total_pages ?? 0,
    paymentMode: order.payment_mode || "online",
    tokenNumber: order.token_number || null,
    expiresAt: order.expires_at || null,
    createdAt: order.created_at,
    paymentStatus: (payment as { status?: string } | null)?.status || "pending",
    paymentTxnId: (payment as { provider_payment_id?: string } | null)?.provider_payment_id || null,
    jobs: jobs.map((job) => {
      const docs = Array.isArray(job.documents) ? job.documents : job.documents ? [job.documents] : [];
      return {
        id: job.id,
        status: job.status,
        failureReason: job.failure_reason || null,
        pages: job.total_pages,
        filename: (docs[0] as { original_filename?: string } | null)?.original_filename || null,
      };
    }),
  });
}
