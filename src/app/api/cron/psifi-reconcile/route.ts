/**
 * PsiFi reconciliation cron (demo).
 *
 * Mirror of SWB's safety-net cron: sweeps any orders that should
 * exist + checks each PsiFi session's true payment_status. If
 * PsiFi shows `paid` but our DB shows `unpaid`, fires the same
 * fulfillment pipeline the webhook would have triggered.
 *
 * The demo has no DB so this is a no-op skeleton — left here so the
 * pattern is visible. In a real integration:
 *
 *   1. SELECT orders WHERE payment_gateway='psifi'
 *      AND payment_status='unpaid' AND created_at >= now() - 6h
 *   2. for each, GET /api/v2/checkout-sessions/:id
 *   3. if paid: POST a synthetic Svix-signed event to your own
 *      /api/psifi/notify endpoint so the atomic flip + side effects
 *      run via the exact same code path as a real webhook
 *   4. if expired: mark order failed/cancelled
 *   5. otherwise leave alone
 *
 * Schedule: every 5 minutes. Vercel cron auth via CRON_SECRET.
 *
 * Heartbeat: configurable via HEARTBEAT_URL_PSIFI_RECONCILE so an
 * external uptime monitor can alert when the cron stops running.
 */
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Demo: no DB to sweep. In production, this is where you'd query
  // unpaid PsiFi orders + probe each session + fire synthetic webhooks
  // for paid-but-not-flipped ones. See SWB's
  // `src/app/api/cron/psifi-reconcile/route.ts` for the reference
  // implementation.
  const summary = {
    scanned: 0,
    reconciled: 0,
    expired: 0,
    stillPending: 0,
    errored: 0,
    note: "Demo skeleton — no DB. See route comment for the pattern.",
  };

  console.log("[cron/psifi-reconcile] ran", summary);

  if (process.env.HEARTBEAT_URL_PSIFI_RECONCILE) {
    fetch(process.env.HEARTBEAT_URL_PSIFI_RECONCILE).catch(() => {});
  }

  return NextResponse.json({ ok: true, summary });
}
