import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashGuestOrderToken } from "@/lib/guest-order";

const mocks = vi.hoisted(() => {
  return {
    adminClient: null as unknown,
    serverUser: null as { id: string } | null,
    deletedOrderIds: [] as string[],
    insertedDocs: [] as unknown[],
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mocks.adminClient,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: mocks.serverUser } }),
    },
  }),
}));

import { POST } from "./route";

describe("POST /api/customer/reprint", () => {
  beforeEach(() => {
    mocks.serverUser = null;
    mocks.deletedOrderIds = [];
    mocks.insertedDocs = [];
  });

  function makeSupabaseStub(opts: {
    sourceDocs: Array<Record<string, unknown>>;
    copyShouldFail?: boolean;
    downloadShouldFail?: boolean;
  }) {
    const validToken = "valid_guest_token_123456";
    const sourceOrder = {
      id: "11111111-1111-4111-8111-111111111111",
      public_id: "PS1024",
      shop_id: "shop-1",
      customer_id: "user-1",
      guest_access_token_hash: hashGuestOrderToken(validToken),
    };

    const makeChain = (table: string) => {
      const state: { action?: string; id?: string; pub?: string } = {};
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: (payload: unknown) => {
          state.action = "insert";
          if (table === "documents") {
            mocks.insertedDocs = Array.isArray(payload) ? payload : [payload];
          }
          return chain;
        },
        delete: () => {
          state.action = "delete";
          return chain;
        },
        eq: (col: string, val: string) => {
          if (col === "id") state.id = val;
          if (col === "public_id") state.pub = val;
          if (state.action === "delete" && table === "orders") {
            mocks.deletedOrderIds.push(val);
            return Promise.resolve({ error: null });
          }
          return chain;
        },
        order: () =>
          Promise.resolve({
            data: table === "documents" ? opts.sourceDocs : [],
            error: null,
          }),
        maybeSingle: async () => {
          if (table === "orders") return { data: sourceOrder, error: null };
          if (table === "shops") return { data: { id: "shop-1", public_id: "demo-shop", name: "Demo", is_active: true }, error: null };
          if (table === "shop_settings") return { data: { accepting_orders: true }, error: null };
          return { data: null, error: null };
        },
        single: async () => {
          if (table === "orders" && state.action === "insert") {
            return { data: { id: "22222222-2222-4222-8222-222222222222", public_id: "PS1025" }, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (v: unknown) => void) => {
          resolve({ error: null });
        },
      };
      return chain;
    };

    return {
      from: (table: string) => makeChain(table),
      storage: {
        from: () => ({
          copy: async () => ({ error: opts.copyShouldFail ? { message: "not found" } : null }),
          download: async () => ({
            data: opts.downloadShouldFail ? null : new Blob([Buffer.from("%PDF-1.4")]),
            error: opts.downloadShouldFail ? { message: "gone" } : null,
          }),
          upload: async () => ({ error: null }),
          remove: async () => ({ error: null }),
        }),
      },
    };
  }

  it("rejects unauthorized reprint calls with 403", async () => {
    mocks.adminClient = makeSupabaseStub({
      sourceDocs: [
        { id: "doc-1", storage_path: "shops/shop-1/source.pdf", original_filename: "notes.pdf", size_bytes: 100, page_count: 3 },
      ],
    });

    const req = new Request("http://localhost/api/customer/reprint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: "11111111-1111-4111-8111-111111111111",
        accessToken: "wrong_token_00000000",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
  });

  it("clones source documents and returns a fresh resume URL for authorized guest token", async () => {
    mocks.adminClient = makeSupabaseStub({
      sourceDocs: [
        { id: "doc-1", storage_path: "shops/shop-1/source.pdf", original_filename: "notes.pdf", size_bytes: 512, page_count: 4 },
      ],
    });

    const req = new Request("http://localhost/api/customer/reprint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: "11111111-1111-4111-8111-111111111111",
        accessToken: "valid_guest_token_123456",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.orderId).toBe("22222222-2222-4222-8222-222222222222");
    expect(json.redirectUrl).toContain("/shop/demo-shop?orderId=22222222-2222-4222-8222-222222222222");
    expect(mocks.insertedDocs).toHaveLength(1);
  });

  it("returns 410 and rolls back draft order if original cloud files were purged", async () => {
    mocks.adminClient = makeSupabaseStub({
      sourceDocs: [
        { id: "doc-1", storage_path: "shops/shop-1/source.pdf", original_filename: "expired.pdf", size_bytes: 512, page_count: 4 },
      ],
      copyShouldFail: true,
      downloadShouldFail: true,
    });

    const req = new Request("http://localhost/api/customer/reprint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: "11111111-1111-4111-8111-111111111111",
        accessToken: "valid_guest_token_123456",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(410);
    expect(mocks.deletedOrderIds).toContain("22222222-2222-4222-8222-222222222222");
  });
});
