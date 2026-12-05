import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
/** Safe to repeat after a interrupted callback or webhook. Never reset claimed/submitted jobs. */
export interface ReleasePaidOrderOptions {
  /** Only true for explicit shopkeeper retries on failed jobs; never reset active/submitted/completed jobs. */
  forceRequeueFailed?: boolean;
}

export interface ReleasePaidOrderResult {
  tokenNumber: number | null;
  status: string;
}

export async function releasePaidOrder(
  client: SupabaseClient,
  orderId: string,
  options: ReleasePaidOrderOptions = {},
): Promise<ReleasePaidOrderResult> {
  const { data: jobs, error: jobsFetchError } = await client
    .from("print_jobs")
    .select("id, status, duplex_step, print_job_pages(side_mode)")
    .eq("order_id", orderId);

  if (jobsFetchError) {
    throw new Error("Payment verified, but print queue lookup failed. Retry verification; do not pay again.");
  }

  const allJobs = jobs || [];
  const nonCancelledJobs = allJobs.filter((j) => j.status !== "cancelled");
  const isDouble = nonCancelledJobs.some((j) =>
    (Array.isArray(j.print_job_pages) ? j.print_job_pages : []).some(
      (p: { side_mode?: string }) => p.side_mode === "double_sided",
    ),
  );
  const nextOrderStatus = isDouble ? "partially_printed" : "paid";

  // Ensure every paid order also receives a sequential shop token_number (idempotent across verify/webhook races)
  let assignedToken: number | null = null;
  let existingOrderToken: number | null = null;
  const ordersTable = client.from("orders") as unknown as {
    select?: (cols: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{ data: { shop_id?: string; token_number?: number | null } | null }>;
      };
    };
  };
  if (typeof ordersTable?.select === "function") {
    const { data: orderRow } = await ordersTable
      .select("shop_id, token_number")
      .eq("id", orderId)
      .maybeSingle();
    if (typeof orderRow?.token_number === "number" && orderRow.token_number > 0) {
      existingOrderToken = orderRow.token_number;
      assignedToken = orderRow.token_number;
    } else if (orderRow?.shop_id && typeof client.rpc === "function") {
      try {
        const { data: tokenData } = await client
          .rpc("generate_counter_token", { p_shop_id: orderRow.shop_id })
          .single();
        if (typeof tokenData === "number" && tokenData > 0) {
          assignedToken = tokenData;
        }
      } catch {
        // Non-fatal: never block releasing a paid print job if token RPC fails
      }
    }
  }

  // Never reset jobs that are already queued, claimed, printing, print_submitted, completed, or cancelled.
  const releasableStatuses = options.forceRequeueFailed
    ? ["draft", "awaiting_payment", "failed"]
    : ["draft", "awaiting_payment"];

  const orderUpdatePayload: Record<string, unknown> = { status: nextOrderStatus };
  if (assignedToken && !existingOrderToken) {
    orderUpdatePayload.token_number = assignedToken;
  }

  const orderUpdatePromise = client
    .from("orders")
    .update(orderUpdatePayload)
    .eq("id", orderId)
    .in("status", ["draft", "awaiting_payment"]);

  const jobUpdatePromises = nonCancelledJobs
    .filter((job) => releasableStatuses.includes(job.status))
    .map((job) => {
      const jobIsDouble = (Array.isArray(job.print_job_pages) ? job.print_job_pages : []).some(
        (p: { side_mode?: string }) => p.side_mode === "double_sided",
      );
      const nextDuplexStep = jobIsDouble
        ? job.duplex_step === "odd_printed" || job.duplex_step === "even"
          ? job.duplex_step
          : "odd"
        : "none";

      return client
        .from("print_jobs")
        .update({
          status: "queued",
          duplex_step: nextDuplexStep,
          claimed_by_agent_id: null,
          claim_expires_at: null,
          failure_reason: null,
          print_attempts: 0,
        })
        .eq("id", job.id)
        .in("status", releasableStatuses);
    });

  const results = await Promise.all([orderUpdatePromise, ...jobUpdatePromises]);
  if (results.some((result) => result.error)) {
    throw new Error("Payment verified, but print queue update failed. Retry verification; do not pay again.");
  }

  // If order status had already moved past awaiting_payment concurrently without a token_number, fill it once idempotently
  if (assignedToken && !existingOrderToken) {
    try {
      await client.from("orders").update({ token_number: assignedToken }).eq("id", orderId).is("token_number", null);
    } catch {
      // Non-fatal
    }
  }

  return { tokenNumber: assignedToken, status: nextOrderStatus };
}
