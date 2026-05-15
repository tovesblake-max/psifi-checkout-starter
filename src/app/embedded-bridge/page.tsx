"use client";

import { useEffect } from "react";

/**
 * Bridge page for embedded-checkout flow.
 *
 * When PsiFi finishes the hosted-checkout payment, it redirects the
 * iframe (NOT the parent window) to whatever `redirect_url` we set
 * at session-create time. In embedded mode that URL is this page.
 *
 * This page runs INSIDE the merchant's iframe, on the merchant's
 * origin, so it can postMessage to `window.parent` freely. The
 * parent's <PsifiEmbeddedCheckout> component listens for the
 * "psifi-checkout-complete" event, dismisses the modal, and
 * navigates the parent page to the real /checkout/callback.
 *
 * If for any reason the parent doesn't catch the message (older
 * browser, unmounted listener, etc.), this page falls back to a
 * top-level navigation after 3 seconds so the customer never gets
 * stuck on a blank iframe.
 */

export default function EmbeddedBridge() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("sessionId") || params.get("session_id") || "";
    const orderNumber = params.get("order_number") || "";

    // Fire the completion message to the parent. The parent's
    // PsifiEmbeddedCheckout component handles dismissing the modal
    // and navigating to /checkout/callback.
    try {
      window.parent.postMessage(
        {
          type: "psifi-checkout-complete",
          sessionId,
          orderNumber,
          ts: Date.now(),
        },
        "*", // we don't restrict because parent origin is unknown here; only the type is the contract
      );
    } catch {
      // If postMessage throws (very rare), fall through to the
      // top-level navigation below.
    }

    // Failsafe: 3 seconds in, if we're still here, force a
    // top-level navigation to the real callback. The
    // PsifiEmbeddedCheckout component normally handles this faster
    // by listening for the postMessage above.
    const t = window.setTimeout(() => {
      try {
        const target = `/checkout/callback?${[
          sessionId ? `sessionId=${encodeURIComponent(sessionId)}` : "",
          orderNumber ? `order_number=${encodeURIComponent(orderNumber)}` : "",
          "method=psifi",
        ]
          .filter(Boolean)
          .join("&")}`;
        // `top` breaks out of the iframe to the parent window.
        if (window.top) window.top.location.href = target;
        else window.location.href = target;
      } catch {
        window.location.href = "/checkout/callback?method=psifi";
      }
    }, 3000);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center px-4 bg-[var(--color-bg)]">
      <div className="text-center max-w-sm">
        <div className="inline-block w-10 h-10 rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)] animate-spin" />
        <p className="mt-4 text-sm text-[var(--color-muted)]">
          Finalizing your payment&hellip;
        </p>
      </div>
    </main>
  );
}
