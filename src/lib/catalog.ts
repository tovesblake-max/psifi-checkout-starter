// Sample demo catalog. In a real integration this would come from
// your DB / Shopify / WooCommerce / etc. Each entry maps 1:1 to a
// PsiFi product after running the sync — the `sku` field becomes
// `metadata.demo_sku` on the PsiFi side, which is how the lookup map
// re-resolves them at checkout.

export interface CatalogItem {
  sku: string;
  name: string;
  description: string;
  priceCents: number;
}

export const CATALOG: CatalogItem[] = [
  {
    sku: "DEMO-001",
    name: "Test purchase",
    description: "A standard demo purchase. Real money, real settlement, merchant absorbs fees.",
    priceCents: 1500,
  },
  {
    sku: "DEMO-ADDON",
    name: "Add-on bump",
    description: "A small add-on the customer can toggle at checkout. Demonstrates multi-line cart support on the PsiFi hosted page.",
    priceCents: 500,
  },
];

export function findItem(sku: string): CatalogItem | undefined {
  return CATALOG.find((c) => c.sku === sku);
}
