// Demo-side SKU → PsiFi product id resolver.
//
// In SWB's production integration this map is persisted in a Postgres
// table (`site_settings.psifi_product_map`) so the lookup is a single
// DB read at checkout. The demo has no DB, so we bootstrap the map
// in-memory from PsiFi's `/products` endpoint on first call and
// cache for 10 minutes.
//
// The mapping key is `demo_sku` (set as PsiFi product metadata at
// sync time). The PsiFi product id is the value.
//
// Falls back to PSIFI_PLACEHOLDER_PRODUCT_ID env if a SKU isn't
// resolvable — keeps unsynced SKUs working through the generic
// "Stillwater BioLabs Order" placeholder.

import { fetchAllProducts } from "@/lib/psifi";

const CACHE_TTL_MS = 10 * 60 * 1000;

let cache: Record<string, string> | null = null;
let cachedAt = 0;

async function loadMap(force = false): Promise<Record<string, string>> {
  if (!force && cache && Date.now() - cachedAt < CACHE_TTL_MS) return cache;
  const products = await fetchAllProducts();
  const map: Record<string, string> = {};
  for (const p of products) {
    const sku = (p.metadata?.demo_sku as string | undefined) || null;
    if (sku) map[sku] = p.id;
  }
  cache = map;
  cachedAt = Date.now();
  return map;
}

export async function resolvePsifiProductId(demoSku: string): Promise<string | null> {
  const map = await loadMap();
  return map[demoSku] ?? (process.env.PSIFI_PLACEHOLDER_PRODUCT_ID || null);
}

export async function resolvePsifiProductIds(
  demoSkus: string[],
): Promise<Array<{ sku: string; productId: string | null; fellBack: boolean }>> {
  const map = await loadMap();
  const placeholder = process.env.PSIFI_PLACEHOLDER_PRODUCT_ID || null;
  return demoSkus.map((sku) => {
    const direct = map[sku];
    if (direct) return { sku, productId: direct, fellBack: false };
    return { sku, productId: placeholder, fellBack: true };
  });
}

/** Force a re-bootstrap on next call. Used by the sync route. */
export function invalidateProductMap() {
  cache = null;
  cachedAt = 0;
}

/** Test-only inspection helper. */
export async function _peekProductMap(): Promise<Record<string, string>> {
  return loadMap();
}
