import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen flex flex-col">
      <div className="flex-1 max-w-3xl mx-auto px-6 py-16">
        <header className="mb-10">
          <p className="text-xs uppercase tracking-[0.18em] text-[var(--color-muted)] mb-2">
            Live PsiFi integration demo
          </p>
          <h1 className="text-4xl font-semibold tracking-tight mb-3">
            Hosted checkout, daily settlement, no reserve.
          </h1>
          <p className="text-lg text-[var(--color-muted)] leading-relaxed">
            This is a real, working end-to-end PsiFi integration. Click the buy
            button below to see the full flow: session creation → hosted payment
            page → webhook verification → confirmation screen.
          </p>
        </header>

        <section className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-6 mb-8">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 mb-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-wider bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[color:var(--color-success)]/20">
                  Demo product
                </span>
              </div>
              <h2 className="text-xl font-semibold mb-1">Test purchase</h2>
              <p className="text-sm text-[var(--color-muted)]">
                $15.00 USD. Real money. Real settlement. Merchant absorbs fees.
              </p>
            </div>
            <Link
              href="/checkout"
              className="inline-flex items-center justify-center px-5 py-3 rounded-lg bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] text-white text-sm font-semibold transition-colors"
            >
              Buy with PsiFi · $15.00
            </Link>
          </div>
        </section>

        <section className="grid sm:grid-cols-2 gap-4 mb-8">
          <Card title="What you'll see">
            <ul className="space-y-1.5 text-sm text-[var(--color-muted)]">
              <li>• Inline customer + address form (no card fields)</li>
              <li>• Redirect to <code className="text-xs">checkout.psifi.app</code></li>
              <li>• Pay via Apple Pay / Google Pay / card / crypto</li>
              <li>• Auto-bounce back to a confirmation screen</li>
              <li>• Real Svix-signed webhook fires in parallel</li>
            </ul>
          </Card>
          <Card title="What's under the hood">
            <ul className="space-y-1.5 text-sm text-[var(--color-muted)]">
              <li>• Next.js 15 App Router</li>
              <li>• Server-authoritative pricing</li>
              <li>• Idempotency-keyed session creation</li>
              <li>• Svix webhook verification (<code className="text-xs">format: &quot;raw&quot;</code>)</li>
              <li>• Belt-and-braces session-status probe</li>
            </ul>
          </Card>
        </section>

        <section className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-6">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-[var(--color-muted)] mb-3">
            About this demo
          </h3>
          <p className="text-sm text-[var(--color-muted)] leading-relaxed mb-3">
            This site stores no orders. The PsiFi session is the source of truth.
            When the customer returns from the hosted page, this server hits{" "}
            <code className="text-xs">GET /api/v2/checkout-sessions/:id</code> to
            confirm payment status, and the webhook handler logs the signed event
            without touching any database.
          </p>
          <p className="text-sm text-[var(--color-muted)] leading-relaxed">
            For a production integration with order persistence, fulfillment,
            confirmation emails, and side-effect orchestration, see the full
            installation skill at{" "}
            <code className="text-xs">docs/psifi-checkout-skill.md</code> in the
            companion repo.
          </p>
        </section>
      </div>

      <footer className="border-t border-[var(--color-border)] py-6 text-center text-xs text-[var(--color-muted)]">
        Powered by{" "}
        <a
          href="https://psifi.app"
          className="underline hover:text-[var(--color-text)]"
          target="_blank"
          rel="noopener noreferrer"
        >
          PsiFi
        </a>{" "}
        · Hosted checkout · Daily crypto settlement
      </footer>
    </main>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-5">
      <h3 className="text-sm font-semibold mb-3">{title}</h3>
      {children}
    </div>
  );
}
