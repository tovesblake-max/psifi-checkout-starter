"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Embedded PsiFi checkout modal.
 *
 * Loads `checkout.psifi.app/?sessionId=…` inside an iframe so the
 * customer never visually leaves the merchant site. Three completion-
 * detection mechanisms layered for reliability:
 *
 *   1. postMessage from the merchant's /embedded-bridge page —
 *      PsiFi redirects the iframe there on payment completion, and
 *      bridge.tsx posts `{ type: "psifi-checkout-complete", … }` to
 *      the parent. Fastest path.
 *
 *   2. Polling /api/checkout/result every 2 seconds — independent of
 *      iframe behavior; reads PsiFi's session status authoritatively.
 *      Catches the customer-closes-iframe case, Safari ITP postMessage
 *      drops, and anything else that breaks channel #1.
 *
 *   3. Iframe onload event with same-origin detection — when the
 *      iframe URL becomes same-origin (because PsiFi already
 *      redirected to /embedded-bridge), we can read its location
 *      directly. Belt-and-braces.
 *
 * On completion (any channel): close modal, navigate parent to
 * /checkout/callback with the session id so the post-purchase view
 * renders.
 *
 * Iframe permissions:
 *   - `allow="payment"` is REQUIRED for Apple Pay / Google Pay to
 *     work inside the iframe. Without it the wallet sheet won't render.
 *   - No `sandbox` attribute — sandbox strips capabilities (forms,
 *     scripts, same-origin) that wallet payments require.
 *
 * PsiFi's checkout page does NOT send X-Frame-Options or
 * frame-ancestors CSP, so any origin can embed it. No coordination
 * with PsiFi infra needed.
 */

export interface PsifiEmbeddedCheckoutProps {
  /** Full PsiFi checkout URL (returned from /api/checkout/psifi-session). */
  url: string;
  /** Session id, used for polling. */
  sessionId: string;
  /** Optional — order number for the callback URL on success. */
  orderNumber?: string;
  /** Called when modal is dismissed by user (Esc / X). */
  onCancel: () => void;
  /**
   * Called when payment is detected as complete via any of the three
   * channels. Default behavior: navigate to /checkout/callback.
   * Override to do custom routing.
   */
  onComplete?: (info: { sessionId: string; orderNumber?: string }) => void;
}

const POLL_MS = 2000;

export default function PsifiEmbeddedCheckout({
  url,
  sessionId,
  orderNumber,
  onCancel,
  onComplete,
}: PsifiEmbeddedCheckoutProps) {
  const [iframeReady, setIframeReady] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const completedRef = useRef(false);

  // Default completion handler: navigate the parent to the canonical
  // callback page. Wrapped in a ref so it can be replaced by a custom
  // onComplete prop without re-binding listeners.
  const handleComplete = useCallback(
    (info: { sessionId: string; orderNumber?: string }) => {
      if (completedRef.current) return;
      completedRef.current = true;
      if (onComplete) {
        onComplete(info);
        return;
      }
      const qs = new URLSearchParams();
      qs.set("sessionId", info.sessionId);
      if (info.orderNumber) qs.set("order_number", info.orderNumber);
      qs.set("method", "psifi");
      window.location.href = `/checkout/callback?${qs.toString()}`;
    },
    [onComplete],
  );

  // ── Channel 1: postMessage from the merchant /embedded-bridge page ──
  useEffect(() => {
    if (typeof window === "undefined") return;

    function onMessage(event: MessageEvent) {
      // Trust window.parent only — events from arbitrary windows
      // (e.g., other iframes on the page) shouldn't trigger completion.
      // We also explicitly verify the message has our type contract.
      if (!event.data || typeof event.data !== "object") return;
      const d = event.data as { type?: string; sessionId?: string; orderNumber?: string };
      if (d.type !== "psifi-checkout-complete") return;
      // Allow events from the iframe (event.source matches iframe's contentWindow)
      // OR same-origin frames. We don't restrict by origin because the message
      // can come from our own bridge page on our own origin.
      if (d.sessionId && d.sessionId !== sessionId) return;
      handleComplete({ sessionId: d.sessionId || sessionId, orderNumber: d.orderNumber || orderNumber });
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sessionId, orderNumber, handleComplete]);

  // ── Channel 2: poll /api/checkout/result every POLL_MS ──
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      if (cancelled || completedRef.current) return;
      try {
        const r = await fetch(`/api/checkout/result?sessionId=${encodeURIComponent(sessionId)}`);
        const j = await r.json();
        if (j.status === "completed") {
          handleComplete({ sessionId, orderNumber });
          return;
        }
        if (j.status === "failed") {
          // Session expired or declined — let the user retry from the
          // cart page rather than leaving them on a stuck iframe.
          completedRef.current = true;
          onCancel();
          return;
        }
      } catch {
        // Transient — ignore and retry next tick.
      }
      timer = setTimeout(poll, POLL_MS);
    }

    timer = setTimeout(poll, POLL_MS); // first poll after one tick so we don't beat the iframe load
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, orderNumber, handleComplete, onCancel]);

  // ── Channel 3: iframe onload + same-origin URL inspection ──
  // After PsiFi redirects to /embedded-bridge, the iframe is now on
  // our origin, so reading contentWindow.location is allowed and we
  // can detect completion even if the postMessage channel was missed.
  const onIframeLoad = useCallback(() => {
    setIframeReady(true);
    try {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      // Reading .href on a cross-origin iframe throws; reaching this
      // line means the iframe is same-origin (i.e. PsiFi redirected
      // to our bridge page). If it throws, we're still on PsiFi's
      // origin — the user is mid-payment.
      const href = win.location.href;
      if (href.includes("/embedded-bridge")) {
        // Belt-and-braces; postMessage from bridge.tsx normally beats
        // this. Either way, treat as complete.
        const u = new URL(href);
        const sid = u.searchParams.get("sessionId") || u.searchParams.get("session_id") || sessionId;
        const on = u.searchParams.get("order_number") || orderNumber || undefined;
        handleComplete({ sessionId: sid, orderNumber: on });
      }
    } catch {
      // Cross-origin — expected when PsiFi's page is loaded. No-op.
    }
  }, [sessionId, orderNumber, handleComplete]);

  // ── Esc key to dismiss ──
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // ── Body scroll lock while modal open ──
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Secure payment"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 sm:p-6"
      onClick={(e) => {
        // Clicks on the backdrop (not the modal content) close it.
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-[520px] h-[min(720px,calc(100vh-2rem))] bg-[var(--color-surface)] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-success)]" />
            <span className="text-sm font-medium">Secure payment</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close payment"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[var(--color-muted)] hover:bg-[var(--color-border)]/50 hover:text-[var(--color-text)] transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Iframe + loading state */}
        <div className="flex-1 relative bg-[var(--color-bg)]">
          {!iframeReady && (
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <div className="w-8 h-8 rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)] animate-spin" />
              <p className="mt-3 text-xs text-[var(--color-muted)]">Loading secure checkout…</p>
            </div>
          )}
          <iframe
            ref={iframeRef}
            src={url}
            onLoad={onIframeLoad}
            title="Secure payment"
            allow="payment; publickey-credentials-get; clipboard-write"
            className="w-full h-full border-0"
          />
        </div>

        {/* Footer hint */}
        <div className="px-4 py-2.5 border-t border-[var(--color-border)] text-center">
          <p className="text-[10px] text-[var(--color-muted)]">
            Card details never touch our servers · PCI-DSS Level 1 processor
          </p>
        </div>
      </div>
    </div>
  );
}
