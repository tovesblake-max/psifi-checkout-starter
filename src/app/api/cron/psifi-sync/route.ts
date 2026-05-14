/**
 * Daily PsiFi catalog sync cron (demo).
 *
 * Re-pushes the CATALOG to PsiFi so any name/description edits flow
 * through without a manual trigger. Schedule: 5am UTC daily.
 *
 * Mirror of /api/admin/psifi-sync but auth-gated by CRON_SECRET
 * instead of DEMO_ADMIN_TOKEN.
 */
import { NextResponse } from "next/server";
import { CATALOG } from "@/lib/catalog";
import { fetchAllProducts, createProduct, updateProduct } from "@/lib/psifi";
import { invalidateProductMap } from "@/lib/psifi-product-map";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const existing = await fetchAllProducts().catch((err) => {
    console.error("[cron/psifi-sync] fetchAllProducts failed", err);
    return null;
  });
  if (!existing) {
    return NextResponse.json({ ok: false, error: "fetch failed" }, { status: 500 });
  }
  const byDemoSku = new Map<string, typeof existing[number]>();
  for (const p of existing) {
    const sku = (p.metadata?.demo_sku as string | undefined) || null;
    if (sku) byDemoSku.set(sku, p);
  }

  let created = 0, updated = 0, unchanged = 0, errors = 0;
  for (const c of CATALOG) {
    const desc = c.description.slice(0, 500);
    const match = byDemoSku.get(c.sku);
    const meta = { demo_sku: c.sku, demo_retail_cents: String(c.priceCents) };
    if (match) {
      if (match.name === c.name && (match.description || "") === desc) {
        unchanged++;
        continue;
      }
      const res = await updateProduct(match.id, { name: c.name, description: desc, metadata: meta });
      if (res.ok) updated++;
      else errors++;
    } else {
      const res = await createProduct({ name: c.name, description: desc, metadata: meta });
      if (res.ok) created++;
      else errors++;
    }
  }

  invalidateProductMap();
  console.log("[cron/psifi-sync] ran", { scanned: CATALOG.length, created, updated, unchanged, errors });

  if (process.env.HEARTBEAT_URL_PSIFI_SYNC) {
    fetch(process.env.HEARTBEAT_URL_PSIFI_SYNC).catch(() => {});
  }

  return NextResponse.json({ ok: true, scanned: CATALOG.length, created, updated, unchanged, errors });
}
