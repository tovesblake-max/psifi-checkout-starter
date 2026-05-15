import { NextResponse } from "next/server";
import { z } from "zod";
import { createCheckoutSession } from "@/lib/psifi";
import { resolvePsifiProductIds } from "@/lib/psifi-product-map";

// Demo endpoint: creates a PsiFi checkout session and returns the
// hosted URL. No DB persistence — the PsiFi session is the source of
// truth. A real integration would also insert an order row here.

const schema = z.object({
  items: z.array(z.object({
    productId: z.string(),
    productName: z.string(),
    variantSku: z.string(),
    variantSize: z.string(),
    price: z.number().int().min(0),
    quantity: z.number().int().min(1),
    slug: z.string(),
  })).min(1),
  customer: z.object({
    firstName: z.string().min(1).max(100),
    lastName: z.string().min(1).max(100),
    email: z.string().email().max(255),
    phone: z.string().min(7).max(30),
  }),
  shippingAddress: z.object({
    address1: z.string().min(1).max(255),
    address2: z.string().max(255).optional(),
    city: z.string().min(1).max(100),
    state: z.string().min(1).max(50),
    zip: z.string().min(1).max(20),
    country: z.string().default("US"),
  }),
  idempotencyKey: z.string().regex(/^[a-fA-F0-9-]{16,64}$/),
  /**
   * When true, point PsiFi's `redirect_url` at our /embedded-bridge
   * page so the iframe completion handshake works. When false / omitted,
   * use the classic /checkout/callback redirect.
   */
  embedded: z.boolean().optional(),
});

function generateOrderNumber(): string {
  const now = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `DEMO-${now}${rand}`;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 },
      );
    }
    const { items, customer, embedded } = parsed.data;

    // Server-authoritative pricing: recompute from canonical product
    // catalog in production. Demo trusts the client price since the
    // catalog is hard-coded.
    const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
    const total = subtotal; // demo: no shipping / no discount

    const orderNumber = generateOrderNumber();
    const siteUrl = (
      process.env.NEXT_PUBLIC_SITE_URL || `https://${request.headers.get("host") || "psifi-demo-checkout.vercel.app"}`
    ).trim().replace(/\/+$/, "");
    // webhook_url is opt-in. PsiFi requires it to exactly match a
    // pre-registered endpoint in their portal (Developer → Webhooks →
    // Webhook Portal). If unset, we omit the field — PsiFi fans out
    // events to ALL registered endpoints on the account instead. For
    // the demo to work out of the box without portal config, leave
    // PSIFI_WEBHOOK_URL unset. To demonstrate the demo's webhook
    // handler specifically, register this site's notify URL in the
    // portal and set PSIFI_WEBHOOK_URL to it.
    const explicitWebhookUrl = (process.env.PSIFI_WEBHOOK_URL || "").trim();

    // Resolve each cart line to its PsiFi product id so the hosted
    // checkout page shows real items (e.g. "Test purchase × 1" +
    // "Add-on bump × 1") instead of one generic placeholder. SKUs
    // that aren't in the synced map fall back to the placeholder
    // env product — logged for awareness.
    const resolved = await resolvePsifiProductIds(items.map((i) => i.variantSku));
    const fellBackSkus = resolved.filter((r) => r.fellBack).map((r) => r.sku);
    if (fellBackSkus.length > 0) {
      console.warn("[psifi-session] unsynced SKUs falling back to placeholder", { orderNumber, skus: fellBackSkus });
    }
    const psifiLineItems = items
      .map((i, idx) => {
        const productId = resolved[idx].productId;
        return productId ? { productId, quantity: i.quantity } : null;
      })
      .filter((x): x is { productId: string; quantity: number } => x !== null);

    if (psifiLineItems.length === 0) {
      return NextResponse.json(
        { error: "Payment system not configured. Run the catalog sync (POST /api/admin/psifi-sync) or set PSIFI_PLACEHOLDER_PRODUCT_ID." },
        { status: 500 },
      );
    }

    const sessionRes = await createCheckoutSession({
      orderNumber,
      totalDollars: total / 100,
      products: psifiLineItems,
      customer: {
        email: customer.email,
        name: `${customer.firstName} ${customer.lastName}`.trim(),
        phone: customer.phone,
      },
      // In embedded mode, PsiFi redirects the IFRAME (not the parent
      // window) at completion. Point it at our /embedded-bridge page
      // which posts a completion message to the parent so the
      // PsifiEmbeddedCheckout modal can close + navigate the real
      // parent page to /checkout/callback. PsiFi appends `session_id`
      // to redirect_url itself on completion; we add order_number
      // ourselves. In classic mode, redirect the parent directly.
      redirectUrl: embedded
        ? `${siteUrl}/embedded-bridge?order_number=${orderNumber}`
        : `${siteUrl}/checkout/callback?order_number=${orderNumber}&method=psifi`,
      webhookUrl: explicitWebhookUrl || undefined,
      // Customer sees the exact sticker price; processing fees are
      // absorbed from merchant proceeds. Cardpay/Banxa/Simplex honor
      // this flag; other rails fall back to portal default.
      merchantPaysFees: true,
      expiresInSeconds: 1800,
      metadata: {
        order_number: orderNumber,
        demo: true,
        unsynced_skus: fellBackSkus.length > 0 ? fellBackSkus.join(",") : undefined,
      },
    });

    if (!sessionRes.ok || !sessionRes.data?.url) {
      console.warn("[psifi-session] gateway error", {
        orderNumber,
        http_status: sessionRes.status,
        error: sessionRes.error,
      });
      return NextResponse.json(
        {
          orderNumber,
          error: "Payment gateway unavailable. Try again.",
          psifi_debug: { http_status: sessionRes.status, error: sessionRes.error },
        },
        { status: 502 },
      );
    }

    console.log("[psifi-session] created", {
      orderNumber,
      sessionId: sessionRes.data.id,
      total_cents: total,
    });

    // The PsiFi `url` already encodes `sessionId` as a query param.
    // We pass our `order_number` too so the callback page can show it
    // without re-querying.
    return NextResponse.json({
      orderNumber,
      sessionId: sessionRes.data.id,
      url: appendSessionIdToRedirect(sessionRes.data.url, sessionRes.data.id),
      total,
      method: "psifi",
      status: "redirect",
    });
  } catch (error) {
    console.error("[psifi-session]", error);
    return NextResponse.json({ error: "Checkout failed" }, { status: 500 });
  }
}

// PsiFi hosted page URL format is `checkout.psifi.app?sessionId=...`
// already, but if it ever omits the ID we want to make sure our callback
// can still resolve. The PsiFi-side redirect_url also gets the
// session_id appended automatically by PsiFi, so this is belt-and-braces.
function appendSessionIdToRedirect(url: string, sessionId: string): string {
  try {
    const u = new URL(url);
    if (!u.searchParams.get("sessionId")) {
      u.searchParams.set("sessionId", sessionId);
    }
    return u.toString();
  } catch {
    return url;
  }
}
