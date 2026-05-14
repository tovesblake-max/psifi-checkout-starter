/**
 * Catalog sync.
 *
 * Pushes every CATALOG entry to PsiFi as a contextual product so the
 * hosted checkout page shows real line items. Auth-gated by a bearer
 * token (`DEMO_ADMIN_TOKEN` env). In a real integration this would
 * use your auth provider's admin role; demo keeps it minimal.
 *
 * Idempotent — matches existing PsiFi products by metadata.demo_sku
 * and PUTs name/description changes; otherwise creates fresh ones.
 * Never deletes orphaned products (preserves line-item references on
 * historical orders).
 *
 * Mirror of SWB's `/api/admin/psifi-sync` route. Once you adapt this
 * file to your codebase, replace CATALOG with your own product list
 * and `metadata.demo_sku` with whatever your SKU field is called.
 */
import { NextResponse } from "next/server";
import { CATALOG } from "@/lib/catalog";
import { fetchAllProducts, createProduct, updateProduct } from "@/lib/psifi";
import { invalidateProductMap } from "@/lib/psifi-product-map";

interface SyncResult {
  ok: boolean;
  scanned: number;
  created: number;
  updated: number;
  unchanged: number;
  errors: Array<{ sku: string; detail: string }>;
  mapping: Record<string, string>;
}

function checkAuth(request: Request): boolean {
  const expected = (process.env.DEMO_ADMIN_TOKEN || "").trim();
  if (!expected) return false;
  const got = request.headers.get("authorization") || "";
  return got === `Bearer ${expected}`;
}

async function handle(request: Request) {
  if (!checkAuth(request)) {
    return NextResponse.json({ error: "Unauthorized — supply Authorization: Bearer <DEMO_ADMIN_TOKEN>" }, { status: 401 });
  }

  // Pull existing PsiFi products and index by demo_sku metadata.
  const existing = await fetchAllProducts();
  const byDemoSku = new Map<string, typeof existing[number]>();
  for (const p of existing) {
    const sku = (p.metadata?.demo_sku as string | undefined) || null;
    if (sku) byDemoSku.set(sku, p);
  }

  const result: SyncResult = {
    ok: true,
    scanned: CATALOG.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    errors: [],
    mapping: {},
  };

  for (const c of CATALOG) {
    const desc = c.description.slice(0, 500);
    const match = byDemoSku.get(c.sku);
    const meta = {
      demo_sku: c.sku,
      demo_retail_cents: String(c.priceCents),
    };
    if (match) {
      const nameChanged = match.name !== c.name;
      const descChanged = (match.description || "") !== desc;
      if (!nameChanged && !descChanged) {
        result.mapping[c.sku] = match.id;
        result.unchanged++;
        continue;
      }
      const res = await updateProduct(match.id, { name: c.name, description: desc, metadata: meta });
      if (res.ok && res.data) {
        result.mapping[c.sku] = match.id;
        result.updated++;
      } else {
        result.errors.push({ sku: c.sku, detail: res.error?.message || `HTTP ${res.status}` });
      }
      continue;
    }
    const res = await createProduct({ name: c.name, description: desc, metadata: meta });
    if (res.ok && res.data) {
      result.mapping[c.sku] = res.data.id;
      result.created++;
    } else {
      result.errors.push({ sku: c.sku, detail: res.error?.message || `HTTP ${res.status}` });
    }
  }

  // Force the in-memory mapping cache to refresh on next checkout.
  invalidateProductMap();

  return NextResponse.json(result);
}

export const POST = handle;
export const GET = handle;
