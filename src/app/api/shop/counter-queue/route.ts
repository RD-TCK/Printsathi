import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authenticateAgent } from "@/lib/agent/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  let shopId: string | null = null;

  // Check agent auth first
  const agentAuth = await authenticateAgent(request);
  if (agentAuth) {
    shopId = agentAuth.shop.id;
  } else {
    // Check shop owner session auth
    const client = await createSupabaseServerClient();
    if (client) {
      const {
        data: { user },
      } = await client.auth.getUser();

      if (user) {
        const { data: member } = await client
          .from("shop_members")
          .select("shop_id")
          .eq("user_id", user.id)
          .maybeSingle();

        if (member) {
          shopId = member.shop_id;
        }
      }
    }
  }

  if (!shopId) {
    return NextResponse.json({ error: "Unauthorized access." }, { status: 401 });
  }

  const adminClient = createSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json({ error: "Database service unavailable." }, { status: 503 });
  }

  // Calculate midnight (00:00:00) of today in Indian Standard Time (Asia/Kolkata)
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffset);
  const istStartOfDay = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), 0, 0, 0) - istOffset,
  );
  // Include tokens created today (IST) OR within the last 2 hours to avoid dropping active tokens at midnight
  const queueSince = new Date(Math.min(istStartOfDay.getTime(), now.getTime() - 2 * 60 * 60 * 1000));

  // Fetch shop settings for payment mode
  const { data: settings } = await adminClient
    .from("shop_settings")
    .select("payment_mode")
    .eq("shop_id", shopId)
    .maybeSingle();

  // Fetch counter orders AND paid online orders created today (IST) so every token (counter or paid online) is visible in the queue
  const baseOrdersQuery = adminClient
    .from("orders")
    .select(
      `
      id,
      public_id,
      status,
      token_number,
      payment_mode,
      total_amount,
      total_pages,
      color_pages,
      black_and_white_pages,
      expires_at,
      created_at,
      documents (
        id,
        original_filename,
        page_count,
        created_at
      ),
      print_jobs (
        id,
        document_id,
        status,
        failure_reason,
        total_pages,
        total_amount,
        duplex_step,
        duplex_printer_name,
        print_job_pages (
          side_mode,
          color_mode,
          paper_size,
          start_page,
          end_page,
          copies
        )
      )
    `,
    )
    .eq("shop_id", shopId);

  const orMethod = (baseOrdersQuery as unknown as { or?: (filter: string) => typeof baseOrdersQuery }).or;
  const filteredOrdersQuery =
    typeof orMethod === "function"
      ? orMethod.call(
          baseOrdersQuery,
          "payment_mode.eq.counter,and(payment_mode.eq.online,status.in.(paid,printing,partially_printed,completed))",
        )
      : baseOrdersQuery.eq("payment_mode", "counter");

  const ordersQuery = filteredOrdersQuery
    .gte("created_at", queueSince.toISOString())
    .order("token_number", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  const { data: orders, error } = await (typeof (ordersQuery as unknown as { limit?: unknown }).limit === "function"
    ? (ordersQuery as unknown as { limit: (n: number) => typeof ordersQuery }).limit(150)
    : ordersQuery);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Look up persisted printer_name assignments from today's submission audit logs (index-backed, non-fatal)
  const submittedPrinterByJobId = new Map<string, string>();
  try {
    const auditFrom = adminClient.from("audit_logs") as unknown as { select?: unknown };
    if (orders && orders.length > 0 && typeof auditFrom?.select === "function") {
      const { data: submitLogs } = await adminClient
        .from("audit_logs")
        .select("entity_id, metadata, created_at")
        .eq("shop_id", shopId)
        .in("action", ["print_job_submitted", "print_job_odd_pages_submitted"])
        .gte("created_at", queueSince.toISOString())
        .order("created_at", { ascending: false })
        .limit(400);
      for (const row of (submitLogs || []) as Array<{ entity_id?: string | null; metadata?: { printer_name?: string | null } | null }>) {
        if (row.entity_id && row.metadata?.printer_name && !submittedPrinterByJobId.has(row.entity_id)) {
          submittedPrinterByJobId.set(row.entity_id, String(row.metadata.printer_name));
        }
      }
    }
  } catch {
    // non-fatal
  }

  const queueItems = (orders || []).map((o) => {
    // If expires_at is null, fallback to created_at + 1 hour (tokens have 1-hour validity)
    const expiresAt = o.expires_at
      ? new Date(o.expires_at)
      : o.created_at
        ? new Date(new Date(o.created_at).getTime() + 60 * 60 * 1000)
        : null;

    const rawJobs = (Array.isArray(o.print_jobs) ? [...o.print_jobs] : []).sort((a, b) => {
      const ta = new Date((a as { created_at?: string }).created_at || 0).getTime();
      const tb = new Date((b as { created_at?: string }).created_at || 0).getTime();
      if (ta !== tb) return ta - tb;
      return String(a.id || "").localeCompare(String(b.id || ""));
    });
    const isCompleted = o.status === "completed" || (rawJobs.length > 0 && rawJobs.every((j: { status: string }) => j.status === "completed"));
    const isPaid = ["paid", "completed", "partially_printed", "printing"].includes(o.status);
    const isCancelled = o.status === "cancelled";
    const hasActivePrintWork = rawJobs.some((j: { status: string }) =>
      ["queued", "claimed", "printing", "print_submitted", "completed"].includes(j.status),
    );
    const isExpired =
      !isPaid &&
      !isCancelled &&
      !isCompleted &&
      !hasActivePrintWork &&
      (o.status === "expired" || (expiresAt ? expiresAt.getTime() <= now.getTime() : false));

    const remainingSeconds = isCompleted || isExpired
      ? 0
      : expiresAt
        ? Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000))
        : 0;

    // Check if any job/page range has double-sided mode and collect copies info
    let isDoubleSided = false;
    // duplexStep reflects the current stage of manual duplex printing.
    // Raw DB values from approve route: "odd" (queued for odd), "even" (queued for even)
    // After agent submission: "odd_printed", "completed"
    let duplexStep: "none" | "odd" | "odd_printed" | "even" | "completed" = "none";
    const copiesDescriptions: string[] = [];

    for (const j of rawJobs) {
      if (j.duplex_step && j.duplex_step !== "none") {
        duplexStep = j.duplex_step as typeof duplexStep;
      }
      const rawPages = Array.isArray(j.print_job_pages) ? j.print_job_pages : [];
      for (const p of rawPages as Array<{
        side_mode?: string;
        start_page: number;
        end_page: number;
        copies?: number;
      }>) {
        if (p.side_mode === "double_sided") {
          isDoubleSided = true;
        }
        const copies = p.copies ?? 1;
        const pageLabel = p.start_page === p.end_page ? `Page ${p.start_page}` : `Pages ${p.start_page}–${p.end_page}`;
        if (copies > 1) {
          copiesDescriptions.push(`${copies} Copies of ${pageLabel}`);
        } else {
          copiesDescriptions.push(`1 Copy of ${pageLabel}`);
        }
      }
    }

    const rawDocuments = (Array.isArray(o.documents) ? [...o.documents] : [])
      .filter((d) => !/\(All \d+ pictures combined\)/i.test(d.original_filename || ""))
      .sort((a, b) => {
        const ta = new Date((a as { created_at?: string }).created_at || 0).getTime();
        const tb = new Date((b as { created_at?: string }).created_at || 0).getTime();
        if (ta !== tb) return ta - tb;
        return String(a.id || "").localeCompare(String(b.id || ""));
      });
    const rawDocsPageSum = rawDocuments.reduce((sum, d) => sum + Math.max(1, d.page_count || 1), 0);
    const configuredPrintedPagesSum = rawJobs.reduce((jobAcc, j) => {
      const rawPages = Array.isArray(j.print_job_pages) ? j.print_job_pages : [];
      if (rawPages.length > 0) {
        return (
          jobAcc +
          rawPages.reduce(
            (pageAcc: number, p: { start_page: number; end_page: number; copies?: number }) =>
              pageAcc + (Math.max(1, p.end_page) - Math.max(1, p.start_page) + 1) * Math.max(1, p.copies ?? 1),
            0,
          )
        );
      }
      return jobAcc + Math.max(0, j.total_pages || 0);
    }, 0);
    const totalPages =
      configuredPrintedPagesSum > 0
        ? configuredPrintedPagesSum
        : rawDocsPageSum > 0
          ? rawDocsPageSum
          : (o.total_pages || 0);
    let oddPagesCount = 0;
    let evenPagesCount = 0;

    for (const j of rawJobs) {
      const rawPages = Array.isArray(j.print_job_pages) ? j.print_job_pages : [];
      let printedSeq = 1;
      for (const p of rawPages as Array<{ start_page: number; end_page: number; copies?: number }>) {
        const start = Math.max(1, p.start_page);
        const end = Math.max(start, p.end_page);
        const copies = Math.max(1, p.copies ?? 1);
        const count = end - start + 1;
        const startsOnOdd = printedSeq % 2 === 1;
        const oddInRange = startsOnOdd ? Math.ceil(count / 2) : Math.floor(count / 2);
        oddPagesCount += oddInRange * copies;
        evenPagesCount += (count - oddInRange) * copies;
        printedSeq += count;
      }
    }

    if (oddPagesCount === 0 && evenPagesCount === 0) {
      oddPagesCount = Math.ceil(totalPages / 2);
      evenPagesCount = Math.floor(totalPages / 2);
    }

    return {
      id: o.id,
      publicId: o.public_id,
      tokenNumber: o.token_number,
      paymentMode: o.payment_mode === "counter" ? "counter" : "online",
      status: isExpired ? "expired" : o.status,
      totalAmount: Number(o.total_amount),
      totalPages,
      colorPages: o.color_pages,
      blackAndWhitePages: o.black_and_white_pages,
      sideMode: isDoubleSided ? "double_sided" : "single_sided",
      copiesSummary: copiesDescriptions.length > 0 ? copiesDescriptions.join(", ") : undefined,
      duplexStep,
      oddPagesCount,
      evenPagesCount,
      expiresAt: o.expires_at,
      remainingSeconds,
      isExpired,
      createdAt: o.created_at,
      documents: rawDocuments.map((d) => ({
        id: d.id,
        filename: d.original_filename,
        pageCount: d.page_count,
      })),
      jobs: rawJobs.map((j: {
        id: string;
        document_id: string;
        status: string;
        failure_reason?: string | null;
        total_pages?: number | null;
        duplex_step?: string | null;
        duplex_printer_name?: string | null;
        print_job_pages?: unknown[];
      }) => ({
        id: j.id,
        documentId: j.document_id,
        status: j.status,
        failureReason: j.failure_reason || null,
        totalPages: j.total_pages,
        duplexStep: j.duplex_step || "none",
        printerName: j.duplex_printer_name || submittedPrinterByJobId.get(j.id) || null,
        pages: (Array.isArray(j.print_job_pages) ? j.print_job_pages : []).map(
          (p: unknown) => {
            const pg = p as { start_page: number; end_page: number; copies?: number; side_mode?: string; color_mode?: string; paper_size?: string };
            return {
              startPage: pg.start_page,
              endPage: pg.end_page,
              copies: pg.copies ?? 1,
              sideMode: pg.side_mode || "single_sided",
              colorMode: pg.color_mode || "black_and_white",
              paperSize: pg.paper_size || "a4",
            };
          },
        ),
      })),
    };
  });

  const pendingActive = queueItems.filter(
    (item) =>
      item.paymentMode === "counter" &&
      (item.status === "awaiting_payment" || item.status === "partially_printed") &&
      !item.isExpired &&
      item.remainingSeconds > 0,
  );

  return NextResponse.json({
    queue: queueItems,
    pendingCount: pendingActive.length,
    paymentMode: settings?.payment_mode || "both",
  });
}
