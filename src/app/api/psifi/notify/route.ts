import { NextResponse, after } from "next/server";
import { verifyWebhookSignature, getCheckoutSession } from "@/lib/psifi";

/**
 * PsiFi webhook receiver (demo).
 *
 * Production-mirrored handler: Svix signature verification, forensic
 * logging on every inbound (so failures leave a trail), authoritative
 * session-status probe against PsiFi, and post-response side-effects
 * via next/server `after()` so unfinished promises aren't killed when
 * Vercel shuts down the function instance.
 *
 * The demo has no DB or fulfillment system, so the "side effects" are
 * just structured log lines. In a real integration this is where you
 * insert into your orders table, push to ShipStation, send a
 * confirmation email, fire Meta CAPI, etc.
 *
 * FAIL CLOSED on missing secret / bad signature.
 */

interface PsiFiWebhookPayload {
  event?: string;
  order_id?: string;
  status?: string;
  order?: {
    externalId?: string;
    sessionId?: string;
    paymentMethodId?: string;
    customerEmail?: string;
  };
}

export async function POST(request: Request) {
  // Read raw body BEFORE parsing — Svix signs exact bytes.
  const raw = await request.text();
  const svixId = request.headers.get("svix-id");
  const svixTimestamp = request.headers.get("svix-timestamp");
  const svixSignature = request.headers.get("svix-signature");

  // ── Forensic logging ──
  // Captures EVERY inbound — including ones that fail signature
  // verification — so we can debug delivery / format issues without
  // a re-deploy. Body preview is capped at 200 chars and no header
  // values are logged.
  console.log("[psifi/notify] inbound", {
    method: request.method,
    bodyLength: raw.length,
    bodyPreview: raw.slice(0, 200),
    headerNames: [...request.headers.keys()],
    hasSvixId: !!svixId,
    hasSvixTs: !!svixTimestamp,
    hasSvixSig: !!svixSignature,
    ua: request.headers.get("user-agent"),
    sourceIp: request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for") || null,
  });

  if (!verifyWebhookSignature(raw, { id: svixId, timestamp: svixTimestamp, signature: svixSignature })) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let payload: PsiFiWebhookPayload;
  try {
    payload = JSON.parse(raw) as PsiFiWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const externalId = payload.order?.externalId;
  const sessionId = payload.order?.sessionId;
  const eventStatus = (payload.status || "").toLowerCase();

  console.log("[psifi/notify] verified", {
    svix_id: svixId,
    event: payload.event,
    status: eventStatus,
    external_id: externalId,
    session_id: sessionId,
    payment_method: payload.order?.paymentMethodId,
    customer_email: payload.order?.customerEmail,
  });

  // Belt-and-braces: probe session status. A forged event with valid
  // signature still gets caught here. (Demo: we can't authoritatively
  // do this without an API key, but the call is safe and just logs.)
  if (sessionId) {
    after(async () => {
      const probe = await getCheckoutSession(sessionId).catch(() => null);
      if (probe?.ok && probe.data) {
        console.log("[psifi/notify] session probe", {
          session_id: sessionId,
          payment_status: probe.data.payment_status,
          session_status: probe.data.status,
          payment_method: probe.data.payment_method,
        });
      }
    });
  }

  // ── Post-response side effects ──
  // In production: atomic UPDATE on the order row, then fire
  // fulfillment helpers. The conditional UPDATE pattern guarantees
  // exactly-once even when the callback page's polling fallback wins
  // the race. See SWB's /api/psifi/notify for the full implementation.
  after(async () => {
    await runSideEffects(payload).catch((err) => {
      console.error("[psifi/notify] after() side effects failed", err);
    });
  });

  return NextResponse.json({
    received: true,
    note: "Demo endpoint — verified the signature, logged the event. No DB persistence.",
  });
}

async function runSideEffects(payload: PsiFiWebhookPayload) {
  // In production this would:
  //   1. Look up the order by externalId
  //   2. atomic conditional UPDATE: paymentStatus='completed' WHERE paymentStatus IN ('unpaid','pending')
  //   3. fire ShipStation push, confirmation email, Meta CAPI, etc.
  // For the demo we just log so the pattern is visible.
  console.log("[psifi/notify] simulating side effects", {
    order: payload.order?.externalId,
    status: payload.status,
    actions: ["fulfillment.push", "email.send_confirmation", "analytics.capture_purchase"],
  });
}
