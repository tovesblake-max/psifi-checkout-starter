// PsiFi Payment API client.
//
// Hosted-checkout flow:
//   1. Server calls createCheckoutSession() → PsiFi returns { id, url }
//   2. Client navigates customer to `url` (hosted on checkout.psifi.app)
//   3. Customer pays (Apple Pay / Google Pay / card / crypto)
//   4. PsiFi redirects back to our `redirect_url`
//   5. PsiFi fires Svix-signed `transaction.updated` webhooks
//
// Source-of-truth: https://docs.psifi.app + https://api.psifi.app/api/v2/openapi.json
// PCI scope: SAQ-A. PAN/CVV never touch our origin.

import { Webhook, WebhookVerificationError } from "svix";

const PSIFI_BASE = (process.env.PSIFI_BASE_URL || "https://api.psifi.app")
  .trim()
  .replace(/\/+$/, "");
const PSIFI_API_KEY = (process.env.PSIFI_API_KEY || "").trim();
const PSIFI_WEBHOOK_SECRET = (process.env.PSIFI_WEBHOOK_SECRET || "").trim();

export type PsiFiSessionStatus = "open" | "complete" | "expired";
export type PsiFiPaymentStatus = "unpaid" | "paid" | "no_payment_required";

export type PsiFiPaymentMethod =
  | "cardpay" | "banxa" | "helio" | "onramper" | "simplex"
  | "transak" | "psifi-account" | "crypto" | "bank";

export interface PsiFiCheckoutSession {
  id: string;
  object: "checkout_session";
  mode: "payment" | "cart";
  status: PsiFiSessionStatus;
  payment_status?: PsiFiPaymentStatus;
  url: string;
  payment_method?: string;
  amount_cents?: number;
  currency?: string;
  external_id?: string;
  customer_email?: string;
  expires_at?: string;
  livemode?: boolean;
  metadata?: Record<string, unknown>;
}

export interface PsiFiProduct {
  id: string;
  object: "product";
  name: string;
  description?: string;
  pricing_context?: "fixed" | "contextual";
  status?: "active" | "inactive";
  metadata?: Record<string, unknown>;
}

interface PsiFiError {
  type: string;
  code: string;
  message: string;
}

export interface PsiFiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: PsiFiError | null;
  raw: string;
}

async function psifiRequest<T>(
  path: string,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  body?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<PsiFiResult<T>> {
  if (!PSIFI_API_KEY) throw new Error("PsiFi not configured. Set PSIFI_API_KEY.");
  const res = await fetch(`${PSIFI_BASE}/api/v2${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": PSIFI_API_KEY,
      ...(extraHeaders || {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch { /* leave null */ }
  const errBody = parsed as { error?: PsiFiError } | null;
  const isErr = !res.ok || (errBody && typeof errBody === "object" && "error" in errBody);
  return {
    ok: res.ok && !isErr,
    status: res.status,
    data: isErr ? null : (parsed as T | null),
    error: isErr && errBody?.error ? errBody.error : null,
    raw,
  };
}

interface CreateSessionParams {
  orderNumber: string;
  totalDollars: number;
  /** Single PsiFi product id (mutually exclusive with `products`). */
  productId?: string;
  /**
   * Multi-line PsiFi products array — one entry per cart SKU. Each
   * referenced PsiFi product should have `pricing_context: "contextual"`
   * so PsiFi doesn't enforce per-line prices (our server stays the
   * pricing authority via `total_amount`).
   */
  products?: Array<{ productId: string; quantity: number }>;
  customer: { email: string; name?: string; phone?: string };
  redirectUrl: string;
  /**
   * Optional. PsiFi requires the URL exactly match a pre-registered
   * endpoint in Developer → Webhooks → Webhook Portal. If omitted,
   * PsiFi fans webhooks out to all registered endpoints on the account.
   */
  webhookUrl?: string;
  paymentMethod?: PsiFiPaymentMethod;
  /**
   * When true, processing fees are absorbed from merchant proceeds
   * (customer pays the exact sticker price). When false or omitted,
   * the portal default applies — typically buyer-pays unless changed
   * in Payment Links → Settings. Cardpay/Banxa/Simplex support
   * configurable; Transak is always merchant-pays; Helio/Onramper/Bank
   * don't honor this flag.
   */
  merchantPaysFees?: boolean;
  expiresInSeconds?: number;
  metadata?: Record<string, unknown>;
}

/** POST /api/v2/checkout-sessions */
export async function createCheckoutSession(
  params: CreateSessionParams,
): Promise<PsiFiResult<PsiFiCheckoutSession>> {
  if (!params.productId && (!params.products || params.products.length === 0)) {
    throw new Error("createCheckoutSession requires either productId or products[]");
  }
  // Build the products line. Multi-line wins if both supplied.
  const productsLine = params.products && params.products.length > 0
    ? params.products.map((p) => ({ productId: p.productId, quantity: p.quantity }))
    : [{ productId: params.productId! }];

  const body: Record<string, unknown> = {
    mode: "payment",
    pricing_strategy: "TOTAL_ONLY",
    products: productsLine,
    total_amount: Math.round(params.totalDollars * 100) / 100,
    external_id: params.orderNumber,
    customer_email: params.customer.email,
    redirect_url: params.redirectUrl,
    expires_in: params.expiresInSeconds ?? 1800,
  };
  if (params.webhookUrl) body.webhook_url = params.webhookUrl;
  if (params.customer.name) body.customer_name = params.customer.name;
  if (params.customer.phone) body.customer_phone = params.customer.phone;
  if (params.paymentMethod) body.payment_method = params.paymentMethod;
  if (params.merchantPaysFees !== undefined) body.merchant_pays_fees = params.merchantPaysFees;
  if (params.metadata) body.metadata = params.metadata;
  return psifiRequest<PsiFiCheckoutSession>(
    "/checkout-sessions",
    "POST",
    body,
    { "Idempotency-Key": params.orderNumber },
  );
}

/** GET /api/v2/products — paginated list of every PsiFi product. */
export async function fetchAllProducts(): Promise<PsiFiProduct[]> {
  const all: PsiFiProduct[] = [];
  let cursor: string | null = null;
  let page = 0;
  while (true) {
    page++;
    const url = new URL(`${PSIFI_BASE}/api/v2/products`);
    if (cursor) url.searchParams.set("starting_after", cursor);
    url.searchParams.set("limit", "100");
    const res = await fetch(url, { headers: { "x-api-key": PSIFI_API_KEY } });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`fetchAllProducts page ${page}: HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    const body = await res.json();
    const data: PsiFiProduct[] = body.data || body.products || [];
    all.push(...data);
    if (!body.has_more || data.length === 0) break;
    cursor = data[data.length - 1].id;
    if (page > 50) break;
  }
  return all;
}

interface UpsertProductInput {
  name: string;
  description?: string;
  metadata?: Record<string, string>;
}

/** POST /api/v2/products — create a contextual product. */
export async function createProduct(input: UpsertProductInput): Promise<PsiFiResult<PsiFiProduct>> {
  return psifiRequest<PsiFiProduct>(
    "/products",
    "POST",
    {
      name: input.name,
      description: input.description || "",
      pricing_context: "contextual",
      status: "active",
      metadata: input.metadata || {},
    },
  );
}

/** PUT /api/v2/products/:id — update an existing product. */
export async function updateProduct(
  productId: string,
  input: UpsertProductInput,
): Promise<PsiFiResult<PsiFiProduct>> {
  return psifiRequest<PsiFiProduct>(
    `/products/${encodeURIComponent(productId)}`,
    "PUT",
    {
      name: input.name,
      description: input.description || "",
      pricing_context: "contextual",
      status: "active",
      metadata: input.metadata || {},
    },
  );
}

/** GET /api/v2/checkout-sessions/:id */
export async function getCheckoutSession(
  sessionId: string,
): Promise<PsiFiResult<PsiFiCheckoutSession>> {
  return psifiRequest<PsiFiCheckoutSession>(
    `/checkout-sessions/${encodeURIComponent(sessionId)}`,
    "GET",
  );
}

/**
 * Verify a PsiFi webhook signature. PsiFi uses Svix.
 *
 * Their secret format is `ep_<rawstring>` (not the Svix-standard
 * `whsec_<base64>`). The Svix constructor base64-decodes by default
 * and throws — use `{ format: "raw" }` to treat the literal bytes as
 * the HMAC key. Strip the `ep_` prefix first.
 */
export function verifyWebhookSignature(
  rawBody: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
): boolean {
  if (!PSIFI_WEBHOOK_SECRET) {
    console.error("[psifi] webhook secret not configured — rejecting");
    return false;
  }
  if (!headers.id || !headers.timestamp || !headers.signature) return false;
  const stripped = PSIFI_WEBHOOK_SECRET.startsWith("ep_")
    ? PSIFI_WEBHOOK_SECRET.slice(3)
    : PSIFI_WEBHOOK_SECRET;
  const useRaw = !PSIFI_WEBHOOK_SECRET.startsWith("whsec_");
  try {
    const wh = new Webhook(stripped, useRaw ? { format: "raw" } : undefined);
    wh.verify(rawBody, {
      "svix-id": headers.id,
      "svix-timestamp": headers.timestamp,
      "svix-signature": headers.signature,
    });
    return true;
  } catch (err) {
    if (err instanceof WebhookVerificationError) {
      console.warn("[psifi] svix verification failed:", err.message);
    } else {
      console.error("[psifi] svix verifier threw", err);
    }
    return false;
  }
}
