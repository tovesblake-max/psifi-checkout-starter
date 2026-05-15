"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CATALOG, findItem } from "@/lib/catalog";
import PsifiEmbeddedCheckout from "@/components/PsifiEmbeddedCheckout";

// Default to embedded-iframe mode so customers never visually leave
// the site. Set NEXT_PUBLIC_PSIFI_EMBEDDED=false to fall back to the
// classic full-page redirect (useful if you want to A/B compare or
// disable embedded mode on a specific deploy).
const USE_EMBEDDED =
  (process.env.NEXT_PUBLIC_PSIFI_EMBEDDED ?? "true").trim().toLowerCase() !== "false";

// Demo cart: a single mandatory item + an optional add-on. Demonstrates
// multi-product PsiFi line items — both items show up on the hosted
// checkout page when the add-on is toggled on.
const PRIMARY = findItem("DEMO-001")!;
const ADDON = findItem("DEMO-ADDON")!;
void CATALOG; // exported in case the demo grows to multi-product browsing

const inputCls =
  "block w-full px-3 py-2.5 bg-white border border-[var(--color-border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)] focus:border-[var(--color-primary)]";

export default function CheckoutPage() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address1, setAddress1] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zip, setZip] = useState("");
  const [addonChecked, setAddonChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Embedded-checkout state. When set, renders the iframe modal.
  const [embedded, setEmbedded] = useState<{ url: string; sessionId: string; orderNumber: string } | null>(null);

  const idempotencyKey = useMemo(() => {
    if (typeof crypto === "undefined" || !crypto.randomUUID) return undefined;
    return crypto.randomUUID();
  }, []);

  const totalCents = PRIMARY.priceCents + (addonChecked ? ADDON.priceCents : 0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!firstName.trim() || !lastName.trim()) {
      setError("Please enter your name.");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email.");
      return;
    }
    if (!phone.trim() || phone.replace(/\D/g, "").length < 7) {
      setError("Please enter a phone number.");
      return;
    }
    if (!address1.trim() || !city.trim() || !state.trim() || !zip.trim()) {
      setError("Please complete your address.");
      return;
    }
    setSubmitting(true);
    try {
      // Cart shape: always include PRIMARY, add ADDON if customer toggled it.
      const items = [
        {
          productId: "demo-product-001",
          productName: PRIMARY.name,
          variantSku: PRIMARY.sku,
          variantSize: "demo",
          price: PRIMARY.priceCents,
          quantity: 1,
          slug: PRIMARY.sku.toLowerCase(),
        },
      ];
      if (addonChecked) {
        items.push({
          productId: "demo-product-addon",
          productName: ADDON.name,
          variantSku: ADDON.sku,
          variantSize: "demo",
          price: ADDON.priceCents,
          quantity: 1,
          slug: ADDON.sku.toLowerCase(),
        });
      }
      const res = await fetch("/api/checkout/psifi-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items,
          customer: { firstName, lastName, email, phone },
          shippingAddress: { address1, city, state, zip, country: "US" },
          idempotencyKey,
          // Tells the route to point PsiFi's redirect_url at our
          // /embedded-bridge page (so the iframe completion handshake
          // works) instead of /checkout/callback directly.
          embedded: USE_EMBEDDED,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const dbg = data.psifi_debug ? ` · ${JSON.stringify(data.psifi_debug)}` : "";
        setError((data.error || "Checkout failed") + dbg);
        setSubmitting(false);
        return;
      }
      if (data.status === "redirect" && data.url) {
        if (USE_EMBEDDED) {
          // Open in iframe modal — customer stays on this page.
          setEmbedded({
            url: data.url,
            sessionId: data.sessionId,
            orderNumber: data.orderNumber,
          });
          setSubmitting(false);
          return;
        }
        // Classic full-page redirect — falls back to this if embedded
        // mode is disabled via NEXT_PUBLIC_PSIFI_EMBEDDED=false.
        window.location.href = data.url;
        return;
      }
      setError("Unexpected response from gateway.");
      setSubmitting(false);
    } catch {
      setError("Network error. Try again.");
      setSubmitting(false);
    }
  };

  const fmt = (cents: number) => `$${(cents / 100).toFixed(2)}`;

  return (
    <main className="min-h-screen px-4 py-8">
      <div className="max-w-2xl mx-auto">
        <Link
          href="/"
          className="inline-flex items-center text-xs text-[var(--color-muted)] hover:text-[var(--color-text)] mb-4"
        >
          ← Back
        </Link>
        <h1 className="text-2xl font-semibold mb-1">Checkout</h1>
        <p className="text-sm text-[var(--color-muted)] mb-6">
          Quick checkout. No account required.
        </p>

        <form onSubmit={submit} className="space-y-4">
          <Section title="Your information">
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="First name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                autoComplete="given-name"
                required
                className={inputCls}
              />
              <input
                type="text"
                placeholder="Last name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                autoComplete="family-name"
                required
                className={inputCls}
              />
            </div>
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              className={`${inputCls} mt-3`}
            />
            <input
              type="tel"
              placeholder="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
              required
              className={`${inputCls} mt-3`}
            />
          </Section>

          <Section title="Shipping address">
            <input
              type="text"
              placeholder="Address line 1"
              value={address1}
              onChange={(e) => setAddress1(e.target.value)}
              autoComplete="address-line1"
              required
              className={inputCls}
            />
            <div className="grid grid-cols-2 gap-3 mt-3">
              <input
                type="text"
                placeholder="City"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                autoComplete="address-level2"
                required
                className={inputCls}
              />
              <input
                type="text"
                placeholder="State (CA)"
                value={state}
                onChange={(e) => setState(e.target.value.toUpperCase())}
                autoComplete="address-level1"
                maxLength={2}
                required
                className={inputCls}
              />
            </div>
            <input
              type="text"
              placeholder="ZIP"
              value={zip}
              onChange={(e) => setZip(e.target.value)}
              autoComplete="postal-code"
              required
              className={`${inputCls} mt-3 max-w-[200px]`}
            />
          </Section>

          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-5">
            <h3 className="text-sm font-semibold mb-3">Order summary</h3>
            <div className="flex justify-between text-sm mb-2">
              <span>{PRIMARY.name}</span>
              <span className="tabular-nums">{fmt(PRIMARY.priceCents)}</span>
            </div>
            {addonChecked && (
              <div className="flex justify-between text-sm mb-2">
                <span>+ {ADDON.name}</span>
                <span className="tabular-nums">{fmt(ADDON.priceCents)}</span>
              </div>
            )}

            {/* Add-on bump checkbox — toggles whether the cart sends
                one or two PsiFi line items, so the demo can show
                multi-product line items in action. */}
            <label className="flex items-start gap-3 mt-3 p-3 rounded-xl border border-dashed border-[var(--color-border)] cursor-pointer hover:border-[var(--color-primary)] transition-colors">
              <input
                type="checkbox"
                checked={addonChecked}
                onChange={(e) => setAddonChecked(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[var(--color-primary)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{ADDON.name}</span>
                  <span className="text-sm font-mono tabular-nums text-[var(--color-muted)]">
                    +{fmt(ADDON.priceCents)}
                  </span>
                </div>
                <p className="text-xs text-[var(--color-muted)] mt-0.5">
                  {ADDON.description}
                </p>
              </div>
            </label>

            <div className="flex justify-between text-base font-semibold pt-3 mt-3 border-t border-[var(--color-border)]">
              <span>Total</span>
              <span className="tabular-nums">{fmt(totalCents)}</span>
            </div>
          </div>

          <div className="bg-[var(--color-bg)] border border-[var(--color-border)] rounded-xl p-4 text-sm text-[var(--color-muted)]">
            <p className="leading-relaxed">
              Tap <strong className="text-[var(--color-text)]">Pay {fmt(totalCents)}</strong> and
              you&apos;ll be sent to PsiFi&apos;s secure checkout where you can pay
              with Apple Pay, Google Pay, card, or crypto. You&apos;ll come right
              back to confirm.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="bg-[var(--color-error-bg)] border border-[color:var(--color-error)]/20 text-[var(--color-error)] rounded-lg px-3 py-2 text-sm"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 rounded-lg bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white text-base font-semibold disabled:opacity-50 transition-colors"
          >
            {submitting ? "Opening secure checkout…" : `Pay ${fmt(totalCents)}`}
          </button>
          <p className="text-[11px] text-center text-[var(--color-muted)]">
            Secure payment · Card details never touch our servers
          </p>
        </form>
      </div>

      {embedded && (
        <PsifiEmbeddedCheckout
          url={embedded.url}
          sessionId={embedded.sessionId}
          orderNumber={embedded.orderNumber}
          onCancel={() => setEmbedded(null)}
        />
      )}
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-5">
      <h3 className="text-sm font-semibold mb-3">{title}</h3>
      {children}
    </div>
  );
}
