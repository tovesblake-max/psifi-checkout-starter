"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

// Poll the result endpoint every 1.5s up to 8 times (~12s). PsiFi's
// hosted checkout redirects the customer back with a `session_id` we
// can probe; the actual payment_status is read from PsiFi's API
// (webhook is parallel — this is the synchronous confirmation path).
const MAX_ATTEMPTS = 8;
const POLL_MS = 1500;

interface ResultPayload {
  status: "completed" | "pending" | "failed" | "unknown";
  paymentStatus?: string;
  sessionStatus?: string;
  amount_cents?: number;
  currency?: string;
  paymentMethod?: string;
  email?: string;
  externalId?: string;
}

export default function CallbackPage() {
  const [state, setState] = useState<"loading" | "success" | "failed" | "pending">("loading");
  const [result, setResult] = useState<ResultPayload | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id") || params.get("sessionId");
    const orderNumber = params.get("order_number");
    if (!sessionId && !orderNumber) {
      setState("failed");
      setResult({ status: "unknown" });
      return;
    }

    let attempts = 0;
    let cancelled = false;

    const poll = async () => {
      attempts++;
      try {
        const qs = new URLSearchParams();
        if (sessionId) qs.set("sessionId", sessionId);
        if (orderNumber) qs.set("orderNumber", orderNumber);
        const res = await fetch(`/api/checkout/result?${qs.toString()}`);
        const data: ResultPayload = await res.json();
        if (cancelled) return;
        setResult(data);
        if (data.status === "completed") {
          setState("success");
          return;
        }
        if (data.status === "failed") {
          setState("failed");
          return;
        }
        if (attempts < MAX_ATTEMPTS) {
          setTimeout(poll, POLL_MS);
        } else {
          setState("pending");
        }
      } catch {
        if (attempts < MAX_ATTEMPTS) {
          setTimeout(poll, POLL_MS);
        } else {
          setState("pending");
        }
      }
    };
    poll();
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="min-h-screen px-4 py-12">
      <div className="max-w-xl mx-auto">
        {state === "loading" && <Loading />}
        {state === "success" && <Success result={result} />}
        {state === "failed" && <Failed result={result} />}
        {state === "pending" && <PendingTimeout result={result} />}
        <div className="mt-8 text-center">
          <Link
            href="/"
            className="text-sm text-[var(--color-muted)] hover:text-[var(--color-text)] underline"
          >
            Back to demo home
          </Link>
        </div>
      </div>
    </main>
  );
}

function Loading() {
  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-8 text-center">
      <Spinner />
      <h1 className="text-xl font-semibold mt-4 mb-2">Verifying your payment</h1>
      <p className="text-sm text-[var(--color-muted)]">
        Hitting PsiFi&apos;s session-status endpoint to confirm.
      </p>
    </div>
  );
}

function Success({ result }: { result: ResultPayload | null }) {
  const fmt = (cents?: number) => (cents ? `$${(cents / 100).toFixed(2)}` : "—");
  return (
    <div className="bg-[var(--color-success-bg)] border border-[color:var(--color-success)]/30 rounded-2xl p-8 text-center">
      <Check />
      <h1 className="text-xl font-semibold mt-4 mb-1 text-[var(--color-success)]">
        Payment confirmed
      </h1>
      <p className="text-sm text-[var(--color-muted)] mb-6">
        PsiFi reported <code className="text-xs font-mono">payment_status: paid</code>.
      </p>
      <dl className="text-left bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-4 space-y-2 text-sm">
        <Row k="Order" v={result?.externalId || "—"} mono />
        <Row k="Amount" v={fmt(result?.amount_cents)} />
        <Row k="Payment method" v={result?.paymentMethod || "—"} />
        <Row k="Email" v={result?.email || "—"} />
        <Row k="Session status" v={result?.sessionStatus || "—"} mono />
      </dl>
    </div>
  );
}

function Failed({ result }: { result: ResultPayload | null }) {
  return (
    <div className="bg-[var(--color-error-bg)] border border-[color:var(--color-error)]/30 rounded-2xl p-8 text-center">
      <X />
      <h1 className="text-xl font-semibold mt-4 mb-1 text-[var(--color-error)]">
        Payment didn&apos;t complete
      </h1>
      <p className="text-sm text-[var(--color-muted)]">
        {result?.sessionStatus === "expired"
          ? "Your checkout session expired. Start a new one to try again."
          : "PsiFi reported the session as not paid. Try again or use a different payment method."}
      </p>
      <Link
        href="/checkout"
        className="inline-flex mt-4 items-center justify-center px-5 py-2.5 rounded-lg bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white text-sm font-semibold"
      >
        Try again
      </Link>
    </div>
  );
}

function PendingTimeout({ result }: { result: ResultPayload | null }) {
  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-8 text-center">
      <Spinner />
      <h1 className="text-xl font-semibold mt-4 mb-1">Still verifying</h1>
      <p className="text-sm text-[var(--color-muted)]">
        Your payment may still be processing. Refresh the page in 30 seconds, or
        check your email for a confirmation. Don&apos;t pay again — you&apos;d be
        charged twice.
      </p>
      <p className="text-[11px] text-[var(--color-muted)] mt-3 font-mono">
        last status: {result?.paymentStatus || "—"} / {result?.sessionStatus || "—"}
      </p>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-[var(--color-muted)] text-xs uppercase tracking-wider">{k}</dt>
      <dd className={`text-right ${mono ? "font-mono text-xs" : ""} text-[var(--color-text)]`}>
        {v}
      </dd>
    </div>
  );
}

function Spinner() {
  return (
    <div className="w-10 h-10 mx-auto rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)] animate-spin" />
  );
}

function Check() {
  return (
    <div className="w-12 h-12 mx-auto rounded-full bg-[var(--color-success)] flex items-center justify-center">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="20 6 9 17 4 12" />
      </svg>
    </div>
  );
}

function X() {
  return (
    <div className="w-12 h-12 mx-auto rounded-full bg-[var(--color-error)] flex items-center justify-center">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </div>
  );
}
