import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { authenticateAgent } from "@/lib/agent/auth";
import { rangeSchema, validateRanges } from "@/lib/customer-print";
import { calculatePricing, type PricingRule } from "@/lib/pricing-engine";
import { effectiveBillingMode } from "@/lib/subscription";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const shopCounterConfigureSchema = z.object({
  orderId: z.string().uuid(),
  previewOnly: z.boolean().optional(),
  documents: z
    .array(
      z.object({
        documentId: z.string().uuid(),
        ranges: z.array(rangeSchema).min(1).max(100),
      }),
    )
    .min(1)
    .max(25),
});

export async function POST(request: Request) {
  let shopId: string | null = null;
  let actorId: string | null = null;

  const agentAuth = await authenticateAgent(request);
  if (agentAuth) {
    shopId = agentAuth.shop.id;
  } else {
    const serverClient = await createSupabaseServerClient();
    if (serverClient) {
      const {
        data: { user },
      } = await serverClient.auth.getUser();
      if (user) {
        const { data: member } = await serverClient
          .from("shop_members")
          .select("shop_id")
          .eq("user_id", user.id)
          .maybeSingle();
        if (member) {
          shopId = member.shop_id;
          actorId = user.id;
        }
      }
    }
  }

  if (!shopId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = shopCounterConfigureSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid document configuration payload." }, { status: 400 });
  }

  const { orderId, previewOnly, documents: requestedConfigs } = parsed.data;
  if (new Set(requestedConfigs.map((d) => d.documentId)).size !== requestedConfigs.length) {
    return NextResponse.json({ error: "Each document can only be configured once." }, { status: 400 });
  }

  const adminClient = createSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Database service unavailable." }, { status: 503 });
  }

  const { data: order, error: orderError } = await adminClient
    .from("orders")
    .select(
      "id, public_id, shop_id, customer_id, status, payment_mode, token_number, expires_at, created_at, pricing_snapshot",
    )
    .eq("id", orderId)
    .eq("shop_id", shopId)
    .maybeSingle();

  if (orderError || !order) {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }

  if (order.payment_mode !== "counter") {
    return NextResponse.json(
      { error: "Configuration editing is only available for Pay at Counter orders." },
      { status: 409 },
    );
  }

  if (order.status === "cancelled") {
    return NextResponse.json({ error: "Cancelled orders cannot be edited." }, { status: 409 });
  }
  if (order.status === "completed") {
    return NextResponse.json({ error: "Completed orders cannot be edited." }, { status: 409 });
  }

  const orderExpiresAt = order.expires_at
    ? new Date(order.expires_at)
    : order.created_at
      ? new Date(new Date(order.created_at).getTime() + 60 * 60 * 1000)
      : null;
  const isExpired =
    !["paid", "completed", "partially_printed"].includes(order.status) &&
    (order.status === "expired" || (orderExpiresAt ? orderExpiresAt.getTime() <= Date.now() : false));
  if (isExpired) {
    return NextResponse.json(
      { error: "This counter token has expired and can no longer be edited." },
      { status: 410 },
    );
  }

  const [{ data: orderDocuments }, { data: existingJobs }, { data: rules }, { data: settings }, { data: subscription }] =
    await Promise.all([
      adminClient
        .from("documents")
        .select("id, order_id, page_count, original_filename, created_at")
        .eq("order_id", orderId)
        .eq("shop_id", shopId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      adminClient
        .from("print_jobs")
        .select(
          "id, document_id, status, total_pages, total_amount, duplex_step, print_job_pages(start_page, end_page, color_mode, paper_size, side_mode, copies)",
        )
        .eq("order_id", orderId),
      adminClient
        .from("pricing_rules")
        .select("color_mode, paper_size, side_mode, min_pages, max_pages, price_per_page")
        .eq("shop_id", shopId)
        .eq("is_active", true),
      adminClient
        .from("shop_settings")
        .select("billing_mode, allow_double_sided")
        .eq("shop_id", shopId)
        .maybeSingle(),
      adminClient
        .from("subscriptions")
        .select("status, trial_end, current_period_end")
        .eq("shop_id", shopId)
        .maybeSingle(),
    ]);

  const docsList = orderDocuments || [];
  const docMap = new Map(docsList.map((d) => [d.id, d]));
  const currentJobs = existingJobs || [];

  const activePrintingJob = currentJobs.find(
    (j) =>
      ["claimed", "printing", "print_submitted"].includes(j.status) ||
      j.duplex_step === "odd_printed" ||
      j.duplex_step === "even",
  );
  if (activePrintingJob) {
    return NextResponse.json(
      { error: "Cannot edit configuration while printing or duplex flip is in progress." },
      { status: 409 },
    );
  }

  const completedJobs = currentJobs.filter((j) => j.status === "completed");
  const editableJobs = currentJobs.filter((j) => j.status !== "completed");
  if (completedJobs.length > 0 && editableJobs.length === 0) {
    return NextResponse.json({ error: "All documents in this order have already printed." }, { status: 409 });
  }

  const completedDocIds = new Set(completedJobs.map((j) => j.document_id));

  for (const cfg of requestedConfigs) {
    const doc = docMap.get(cfg.documentId);
    if (!doc) {
      return NextResponse.json({ error: "Invalid document reference for this order." }, { status: 400 });
    }
    if (completedDocIds.has(doc.id)) {
      return NextResponse.json(
        { error: `"${doc.original_filename}" is already printed and cannot be reconfigured.` },
        { status: 409 },
      );
    }
    const rangeErr = validateRanges(cfg.ranges, Math.max(1, doc.page_count || 1));
    if (rangeErr) {
      return NextResponse.json({ error: `${doc.original_filename}: ${rangeErr}` }, { status: 400 });
    }
  }

  if (!rules?.length) {
    return NextResponse.json({ error: "Pricing rules are not configured for this shop." }, { status: 409 });
  }

  const normalizedRules = rules.map((rule) => ({
    ...rule,
    price_per_page: Number(rule.price_per_page),
    is_active: true,
  })) as PricingRule[];
  const billingMode = effectiveBillingMode(settings?.billing_mode, subscription);

  const requestedRanges = requestedConfigs.flatMap((c) => c.ranges);
  if (settings?.allow_double_sided === false && requestedRanges.some((r) => r.sideMode === "double_sided")) {
    return NextResponse.json(
      { error: "Double-sided printing is disabled in this shop's settings." },
      { status: 409 },
    );
  }

  let editedPricing;
  try {
    editedPricing = calculatePricing(requestedRanges, normalizedRules, billingMode);
  } catch (pricingErr) {
    return NextResponse.json(
      { error: pricingErr instanceof Error ? pricingErr.message : "Could not calculate updated pricing." },
      { status: 409 },
    );
  }

  // Keep already-completed jobs' pages/amounts untouched if any exist in a partially printed order
  let completedAmount = 0;
  let completedColorPages = 0;
  let completedBwPages = 0;
  for (const cJob of completedJobs) {
    completedAmount += Number(cJob.total_amount || 0);
    const cPages = Array.isArray(cJob.print_job_pages) ? cJob.print_job_pages : [];
    for (const pg of cPages as Array<{ start_page: number; end_page: number; copies?: number; color_mode?: string }>) {
      const count = (Math.max(1, pg.end_page) - Math.max(1, pg.start_page) + 1) * Math.max(1, pg.copies ?? 1);
      if (pg.color_mode === "color") completedColorPages += count;
      else completedBwPages += count;
    }
  }

  const totalAmount = Number((completedAmount + editedPricing.total).toFixed(2));
  const colorPages = completedColorPages + editedPricing.colorPages;
  const blackAndWhitePages = completedBwPages + editedPricing.blackAndWhitePages;
  const totalPages = colorPages + blackAndWhitePages;

  if (previewOnly) {
    return NextResponse.json({
      success: true,
      preview: true,
      orderId: order.id,
      tokenNumber: order.token_number ?? null,
      totalAmount,
      totalPages,
      colorPages,
      blackAndWhitePages,
    });
  }

  // Sort edited documents by upload order to keep print_jobs created_at strictly sequential
  const configByDocId = new Map(requestedConfigs.map((c) => [c.documentId, c.ranges]));
  const orderedConfigs = docsList
    .filter((d) => configByDocId.has(d.id))
    .map((d) => ({
      document: d,
      ranges: configByDocId.get(d.id)!,
    }));

  const resolvedJobs = orderedConfigs.map((item) => {
    const printedPages = item.ranges.reduce(
      (sum, r) => sum + (r.endPage - r.startPage + 1) * Math.max(1, r.copies ?? 1),
      0,
    );
    const maxCopies = Math.max(1, ...item.ranges.map((r) => Math.max(1, r.copies ?? 1)));
    const rawTotal = calculatePricing(item.ranges, normalizedRules, billingMode).total;
    return {
      document: item.document,
      ranges: item.ranges,
      rawCents: Math.round((rawTotal + Number.EPSILON) * 100),
      printedPages,
      maxCopies,
    };
  });

  const editableJobIds = editableJobs.map((j) => j.id);
  if (editableJobIds.length > 0) {
    const { error: delPagesErr } = await adminClient
      .from("print_job_pages")
      .delete()
      .in("print_job_id", editableJobIds);
    if (delPagesErr) {
      return NextResponse.json({ error: "Could not clear previous page ranges." }, { status: 500 });
    }
    const { error: delJobsErr } = await adminClient
      .from("print_jobs")
      .delete()
      .in("id", editableJobIds)
      .eq("order_id", orderId);
    if (delJobsErr) {
      return NextResponse.json({ error: "Could not replace previous print jobs." }, { status: 500 });
    }
  }

  const targetEditedCents = Math.round((editedPricing.total + Number.EPSILON) * 100);
  const rawCentsSum = resolvedJobs.reduce((sum, item) => sum + item.rawCents, 0);
  let allocatedCents = 0;

  const isAwaitingApproval = order.status === "awaiting_payment";
  const nextJobStatus = isAwaitingApproval ? "awaiting_payment" : "failed";
  const nextFailureReason = isAwaitingApproval ? null : "Configuration updated — click Force Print to print";
  const jobInsertBaseMs = Date.now();

  const jobsToInsert: Array<Record<string, unknown>> = [];
  const pagesToInsert: Array<Record<string, unknown>> = [];

  for (let idx = 0; idx < resolvedJobs.length; idx++) {
    const item = resolvedJobs[idx];
    const jobCents =
      idx === resolvedJobs.length - 1
        ? Math.max(0, targetEditedCents - allocatedCents)
        : rawCentsSum > 0
          ? Math.round((targetEditedCents * item.rawCents) / rawCentsSum)
          : Math.round(targetEditedCents / resolvedJobs.length);
    allocatedCents += jobCents;

    const newJobId = crypto.randomUUID();
    jobsToInsert.push({
      id: newJobId,
      order_id: orderId,
      shop_id: shopId,
      customer_id: order.customer_id,
      document_id: item.document.id,
      status: nextJobStatus,
      failure_reason: nextFailureReason,
      total_pages: item.printedPages,
      copies: item.maxCopies,
      total_amount: Number((jobCents / 100).toFixed(2)),
      idempotency_key: crypto.randomUUID(),
      created_at: new Date(jobInsertBaseMs + idx).toISOString(),
    });

    for (const range of item.ranges) {
      pagesToInsert.push({
        print_job_id: newJobId,
        start_page: range.startPage,
        end_page: range.endPage,
        color_mode: range.colorMode,
        paper_size: range.paperSize,
        side_mode: range.sideMode ?? "single_sided",
        copies: range.copies ?? 1,
      });
    }
  }

  if (jobsToInsert.length > 0) {
    const { error: insertJobsErr } = await adminClient.from("print_jobs").insert(jobsToInsert);
    if (insertJobsErr) {
      return NextResponse.json({ error: "Could not save updated print jobs." }, { status: 500 });
    }
  }

  if (pagesToInsert.length > 0) {
    const { error: insertPagesErr } = await adminClient.from("print_job_pages").insert(pagesToInsert);
    if (insertPagesErr) {
      return NextResponse.json({ error: "Could not save updated page ranges." }, { status: 500 });
    }
  }

  const existingSnapshot =
    order.pricing_snapshot && typeof order.pricing_snapshot === "object"
      ? (order.pricing_snapshot as Record<string, unknown>)
      : null;
  const customerPhone =
    existingSnapshot && typeof existingSnapshot.customer_phone === "string"
      ? existingSnapshot.customer_phone
      : null;
  const nextPricingSnapshot = customerPhone
    ? { rules: editedPricing.pricingRuleSnapshot, customer_phone: customerPhone }
    : editedPricing.pricingRuleSnapshot;

  const orderUpdate: Record<string, unknown> = {
    total_amount: totalAmount,
    total_pages: totalPages,
    color_pages: colorPages,
    black_and_white_pages: blackAndWhitePages,
    pricing_snapshot: nextPricingSnapshot,
    pricing_calculated_at: new Date().toISOString(),
  };

  const { error: orderUpdateErr } = await adminClient
    .from("orders")
    .update(orderUpdate)
    .eq("id", orderId)
    .eq("shop_id", shopId);

  if (orderUpdateErr) {
    return NextResponse.json({ error: "Could not update order totals." }, { status: 500 });
  }

  try {
    await adminClient.from("payments").update({ amount: totalAmount }).eq("order_id", orderId);
  } catch {
    // Non-fatal if no counter payment record exists yet
  }

  try {
    await adminClient.from("audit_logs").insert({
      shop_id: shopId,
      actor_id: actorId,
      action: "counter_order_reconfigured",
      entity_type: "order",
      entity_id: orderId,
      metadata: {
        token_number: order.token_number ?? null,
        total_amount: totalAmount,
        total_pages: totalPages,
        color_pages: colorPages,
        black_and_white_pages: blackAndWhitePages,
        replaced_job_ids: editableJobIds,
      },
    });
  } catch {
    // Non-fatal audit log insert
  }

  return NextResponse.json({
    success: true,
    orderId: order.id,
    tokenNumber: order.token_number ?? null,
    totalAmount,
    totalPages,
    colorPages,
    blackAndWhitePages,
    replacedJobIds: editableJobIds,
  });
}
