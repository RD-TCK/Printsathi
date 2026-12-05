import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mockAdminClient = {
  from: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mockAdminClient,
}));

vi.mock("@/lib/agent/auth", () => ({
  authenticateAgent: vi.fn().mockResolvedValue({
    shop: { id: "11111111-1111-4111-8111-111111111111" },
    agent: { id: "22222222-2222-4222-8222-222222222222" },
  }),
}));

const ORDER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OLD_JOB_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("Shop Counter Order Configure API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects editing online-paid (non-counter) orders", async () => {
    mockAdminClient.from.mockImplementation((table: string) => {
      if (table === "orders") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: ORDER_ID,
                    public_id: "ORD-1",
                    shop_id: "11111111-1111-4111-8111-111111111111",
                    status: "paid",
                    payment_mode: "razorpay",
                    token_number: 5,
                    expires_at: null,
                    created_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const req = new Request("http://localhost/api/shop/counter-order/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: ORDER_ID,
        documents: [
          {
            documentId: DOC_ID,
            ranges: [
              {
                startPage: 1,
                endPage: 2,
                colorMode: "color",
                paperSize: "a4",
                sideMode: "single_sided",
                copies: 1,
              },
            ],
          },
        ],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(409);
    const json = (await res.json()) as { error?: string };
    expect(json.error).toContain("Pay at Counter");
  });

  it("reconfigures an awaiting counter order and preserves the existing tokenNumber", async () => {
    const insertedJobs: Array<Record<string, unknown>> = [];
    const insertedPages: Array<Record<string, unknown>> = [];
    const orderUpdates: Array<Record<string, unknown>> = [];

    mockAdminClient.from.mockImplementation((table: string) => {
      if (table === "orders") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: ORDER_ID,
                    public_id: "ORD-12",
                    shop_id: "11111111-1111-4111-8111-111111111111",
                    customer_id: null,
                    status: "awaiting_payment",
                    payment_mode: "counter",
                    token_number: 12,
                    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
                    created_at: new Date().toISOString(),
                    pricing_snapshot: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
          update: vi.fn((payload: Record<string, unknown>) => {
            orderUpdates.push(payload);
            return {
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ error: null }),
              }),
            };
          }),
        };
      }
      if (table === "documents") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  order: vi.fn().mockResolvedValue({
                    data: [
                      {
                        id: DOC_ID,
                        order_id: ORDER_ID,
                        page_count: 4,
                        original_filename: "notes.pdf",
                        created_at: new Date().toISOString(),
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "print_jobs") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [
                {
                  id: OLD_JOB_ID,
                  document_id: DOC_ID,
                  status: "awaiting_payment",
                  total_pages: 4,
                  total_amount: 8,
                  duplex_step: "none",
                  print_job_pages: [],
                },
              ],
              error: null,
            }),
          }),
          delete: vi.fn().mockReturnValue({
            in: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
          insert: vi.fn(async (rows: Array<Record<string, unknown>>) => {
            insertedJobs.push(...rows);
            return { error: null };
          }),
        };
      }
      if (table === "print_job_pages") {
        return {
          delete: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({ error: null }),
          }),
          insert: vi.fn(async (rows: Array<Record<string, unknown>>) => {
            insertedPages.push(...rows);
            return { error: null };
          }),
        };
      }
      if (table === "pricing_rules") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    color_mode: "color",
                    paper_size: "a4",
                    side_mode: "double_sided",
                    min_pages: 1,
                    max_pages: null,
                    price_per_page: 5,
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "shop_settings") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { billing_mode: "shop_absorbed", allow_double_sided: true },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "subscriptions") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { status: "active", trial_end: null, current_period_end: null },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "payments") {
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        };
      }
      if (table === "audit_logs") {
        return {
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const req = new Request("http://localhost/api/shop/counter-order/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: ORDER_ID,
        documents: [
          {
            documentId: DOC_ID,
            ranges: [
              {
                startPage: 1,
                endPage: 4,
                colorMode: "color",
                paperSize: "a4",
                sideMode: "double_sided",
                copies: 2,
              },
            ],
          },
        ],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      success: boolean;
      tokenNumber: number;
      totalAmount: number;
      totalPages: number;
      colorPages: number;
      blackAndWhitePages: number;
      replacedJobIds: string[];
    };
    expect(json.success).toBe(true);
    expect(json.tokenNumber).toBe(12);
    expect(json.totalPages).toBe(8);
    expect(json.colorPages).toBe(8);
    expect(json.blackAndWhitePages).toBe(0);
    expect(json.totalAmount).toBe(40);
    expect(json.replacedJobIds).toEqual([OLD_JOB_ID]);
    expect(insertedJobs).toHaveLength(1);
    expect(insertedJobs[0].id).not.toBe(OLD_JOB_ID);
    expect(insertedJobs[0].status).toBe("awaiting_payment");
    expect(insertedPages).toHaveLength(1);
    expect(insertedPages[0].color_mode).toBe("color");
    expect(insertedPages[0].side_mode).toBe("double_sided");
    expect(insertedPages[0].copies).toBe(2);
    expect(orderUpdates[0].total_amount).toBe(40);
  });

  it("blocks editing while a job in the order is actively printing", async () => {
    mockAdminClient.from.mockImplementation((table: string) => {
      if (table === "orders") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: ORDER_ID,
                    public_id: "ORD-12",
                    shop_id: "11111111-1111-4111-8111-111111111111",
                    status: "paid",
                    payment_mode: "counter",
                    token_number: 12,
                    expires_at: null,
                    created_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "documents") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  order: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "print_jobs") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [{ id: OLD_JOB_ID, document_id: DOC_ID, status: "printing", duplex_step: "none" }],
              error: null,
            }),
          }),
        };
      }
      if (table === "pricing_rules") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        };
      }
      if (table === "shop_settings" || table === "subscriptions") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const req = new Request("http://localhost/api/shop/counter-order/configure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: ORDER_ID,
        documents: [
          {
            documentId: DOC_ID,
            ranges: [
              {
                startPage: 1,
                endPage: 2,
                colorMode: "black_and_white",
                paperSize: "a4",
                sideMode: "single_sided",
                copies: 1,
              },
            ],
          },
        ],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(409);
  });
});
