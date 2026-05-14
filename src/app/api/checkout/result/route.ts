import { NextResponse } from "next/server";
import { getCheckoutSession } from "@/lib/psifi";

// Callback-page polling fallback. PsiFi's hosted checkout redirects
// back to /checkout/callback?session_id=... (it appends the id even
// if we forget to). The callback page polls this endpoint up to 8x
// at 1.5s intervals to give the webhook time to settle the session.
//
// Source of truth is PsiFi's session itself — we hit
// GET /api/v2/checkout-sessions/:id and surface the canonical
// payment_status + status.

export async function GET(request: Request) {
  const url = new URL(request.url);
  const sessionId =
    url.searchParams.get("sessionId") ||
    url.searchParams.get("session_id") ||
    null;

  if (!sessionId) {
    return NextResponse.json({ status: "unknown", error: "sessionId required" }, { status: 400 });
  }

  const probe = await getCheckoutSession(sessionId);
  if (!probe.ok || !probe.data) {
    return NextResponse.json(
      {
        status: "unknown",
        error: probe.error?.message || "Probe failed",
        sessionStatus: null,
      },
      { status: 200 },
    );
  }

  const s = probe.data;
  const status: "completed" | "failed" | "pending" =
    s.payment_status === "paid"
      ? "completed"
      : s.status === "expired"
        ? "failed"
        : "pending";

  return NextResponse.json({
    status,
    sessionId,
    paymentStatus: s.payment_status,
    sessionStatus: s.status,
    amount_cents: s.amount_cents,
    currency: s.currency,
    paymentMethod: s.payment_method,
    email: s.customer_email,
    externalId: s.external_id,
  });
}
