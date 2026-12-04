import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createGuestOrderToken, hashGuestOrderToken } from "@/lib/guest-order";
import { assertShopCanPrice } from "@/lib/pricing-engine";

export const runtime = "nodejs";
export const maxDuration = 60;

const ReprintSchema = z
  .object({
    orderId: z.string().uuid().optional(),
    publicOrderId: z.string().trim().min(4).max(40).optional(),
    accessToken: z.string().min(10).optional(),
  })
  .refine((v) => Boolean(v.orderId || v.publicOrderId), {
    message: "Missing orderId or publicOrderId",
  });

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = ReprintSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid reprint request." }, { status: 400 });
  }

  const client = createSupabaseAdminClient();
  if (!client) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }

  const { orderId, publicOrderId, accessToken } = parsed.data;
  const orderQuery = client
    .from("orders")
    .select("id, public_id, shop_id, customer_id, guest_access_token_hash");

  const { data: sourceOrder, error: orderError } = orderId
    ? await orderQuery.eq("id", orderId).maybeSingle()
    : await orderQuery.eq("public_id", publicOrderId!).maybeSingle();

  if (orderError || !sourceOrder) {
    return NextResponse.json({ error: "Original order not found." }, { status: 404 });
  }

  // Verify access via guest accessToken OR authenticated customer session
  let isAuthorized = false;
  if (accessToken && sourceOrder.guest_access_token_hash) {
    if (sourceOrder.guest_access_token_hash === hashGuestOrderToken(accessToken)) {
      isAuthorized = true;
    }
  }

  let sessionCustomerId: string | null = sourceOrder.customer_id || null;
  if (!isAuthorized) {
    const serverClient = await createSupabaseServerClient();
    if (serverClient) {
      const {
        data: { user },
      } = await serverClient.auth.getUser();
      if (user && sourceOrder.customer_id === user.id) {
        isAuthorized = true;
        sessionCustomerId = user.id;
      }
    }
  }

  if (!isAuthorized) {
    return NextResponse.json({ error: "Order authorization required to reprint." }, { status: 403 });
  }

  const [{ data: shop }, { data: settings }, { data: sourceDocs }] = await Promise.all([
    client.from("shops").select("id, public_id, name, is_active").eq("id", sourceOrder.shop_id).maybeSingle(),
    client.from("shop_settings").select("accepting_orders").eq("shop_id", sourceOrder.shop_id).maybeSingle(),
    client
      .from("documents")
      .select(
        "id, storage_path, normalized_storage_path, original_filename, mime_type, size_bytes, page_count",
      )
      .eq("order_id", sourceOrder.id)
      .order("created_at", { ascending: true }),
  ]);

  if (!shop) {
    return NextResponse.json({ error: "Print shop not found." }, { status: 404 });
  }

  try {
    assertShopCanPrice({
      isActive: shop.is_active,
      acceptingOrders: settings?.accepting_orders === true,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Shop is not accepting orders right now." },
      { status: 409 },
    );
  }

  if (!sourceDocs || sourceDocs.length === 0) {
    return NextResponse.json(
      { error: "Original files have expired or been purged. Please re-upload your documents." },
      { status: 410 },
    );
  }

  // Create fresh draft order for the reprint
  const guestToken = createGuestOrderToken();
  const { data: newOrder, error: newOrderError } = await client
    .from("orders")
    .insert({
      shop_id: shop.id,
      customer_id: sessionCustomerId,
      idempotency_key: crypto.randomUUID(),
      guest_access_token_hash: guestToken.hash,
      status: "draft",
    })
    .select("id, public_id")
    .single();

  if (newOrderError || !newOrder) {
    return NextResponse.json({ error: "Could not initialize reprint order." }, { status: 500 });
  }

  const createdStoragePaths: string[] = [];
  const docsToInsert: Array<Record<string, unknown>> = [];

  try {
    for (const srcDoc of sourceDocs) {
      const newDocId = crypto.randomUUID();
      const srcPath = String(srcDoc.normalized_storage_path || srcDoc.storage_path || "");
      let dstPath = srcPath;

      if (!srcPath.startsWith("local://")) {
        dstPath = `shops/${shop.id}/orders/${newOrder.id}/documents/${newDocId}/source.pdf`;
        const { error: copyErr } = await client.storage.from("print-documents").copy(srcPath, dstPath);
        if (copyErr) {
          // Fallback to download+upload if storage copy fails across paths
          const { data: blob, error: dlErr } = await client.storage.from("print-documents").download(srcPath);
          if (dlErr || !blob) {
            continue;
          }
          const buf = Buffer.from(await blob.arrayBuffer());
          const { error: upErr } = await client.storage
            .from("print-documents")
            .upload(dstPath, buf, { contentType: srcDoc.mime_type || "application/pdf", upsert: false });
          if (upErr) {
            continue;
          }
        }
        createdStoragePaths.push(dstPath);

        // Best-effort copy of page 1 preview so preview loads immediately
        const srcPreview = `shops/${shop.id}/orders/${sourceOrder.id}/documents/${srcDoc.id}/preview_v2.jpg`;
        const dstPreview = `shops/${shop.id}/orders/${newOrder.id}/documents/${newDocId}/preview_v2.jpg`;
        await client.storage.from("print-documents").copy(srcPreview, dstPreview).catch(() => {});
      }

      docsToInsert.push({
        id: newDocId,
        shop_id: shop.id,
        order_id: newOrder.id,
        customer_id: sessionCustomerId,
        storage_path: dstPath,
        normalized_storage_path: dstPath,
        original_filename: srcDoc.original_filename,
        mime_type: srcDoc.mime_type || "application/pdf",
        normalized_mime_type: "application/pdf",
        size_bytes: srcDoc.size_bytes,
        page_count: srcDoc.page_count,
        processing_status: "ready",
      });
    }

    if (docsToInsert.length === 0) {
      await client.from("orders").delete().eq("id", newOrder.id);
      return NextResponse.json(
        { error: "Original files have already been removed for privacy. Please upload your document again." },
        { status: 410 },
      );
    }

    const { error: docInsertErr } = await client.from("documents").insert(docsToInsert);
    if (docInsertErr) {
      throw new Error("Could not register reprinted documents.");
    }

    const redirectUrl = `/shop/${encodeURIComponent(shop.public_id)}?orderId=${encodeURIComponent(newOrder.id)}&token=${encodeURIComponent(guestToken.token)}`;
    return NextResponse.json(
      {
        success: true,
        orderId: newOrder.id,
        orderPublicId: newOrder.public_id,
        accessToken: guestToken.token,
        shopPublicId: shop.public_id,
        documentCount: docsToInsert.length,
        redirectUrl,
      },
      { status: 201 },
    );
  } catch (err) {
    if (createdStoragePaths.length > 0) {
      await client.storage.from("print-documents").remove(createdStoragePaths).catch(() => {});
    }
    try {
      await client.from("orders").delete().eq("id", newOrder.id);
    } catch {
      // ignore rollback failure
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to clone print order." },
      { status: 500 },
    );
  }
}
