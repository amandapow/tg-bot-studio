/**
 * Pure cart re-pricing for the Stars checkout chain. Extracted from the mini
 * apps service so the money-path logic is unit-testable without Prisma.
 */

/** One client-submitted cart line. */
export interface ClientCartItem {
  id: string;
  quantity: number;
}

/** One server-verified cart line (prices always re-read from the catalog). */
export interface VerifiedCartItem {
  id: string;
  title: string;
  price: number;
  quantity: number;
  /** Catalog metadata carried through so fulfilment can branch on it. */
  category?: string;
  seller?: string;
  productType?: string;
  fulfillment?: string;
  currency?: string;
  available?: boolean;
  description?: string;
  /** Telegram file id for instant document delivery (auto fulfilment). */
  fileId?: string;
  /** Hosted link delivered when no file is attached. */
  fileUrl?: string;
  /** Access instructions sent with the delivery. */
  deliveryText?: string;
}

/** Catalog product shape accepted by the re-pricer. */
interface CatalogProduct {
  id: string;
  title: string;
  price: number;
  category?: string;
  seller?: string;
  type?: string;
  fulfillment?: string;
  currency?: string;
  available?: boolean;
  description?: string;
  fileId?: string;
  fileUrl?: string;
  deliveryText?: string;
}

/**
 * Re-prices a client cart against the server-side catalog: unknown products
 * are dropped, quantities clamp to >= 1, prices come only from stored config,
 * and an empty result is an error — the client's submitted totals are never
 * trusted. Catalog metadata (category, seller, product type, fulfillment,
 * currency, availability, description) is copied through for the order record
 * so downstream fulfilment and the AI salesperson see the real values.
 * @param {string | null} configJson - Mini App config JSON (`products` array).
 * @param {Array<{id: string; quantity: number}>} clientItems - Client cart.
 * @returns {{verifiedItems: VerifiedCartItem[]; total: number}} Verified cart.
 * @throws {Error} When no client item matches a catalog product.
 */
export function verifyCatalogOrder(
  configJson: string | null,
  clientItems: Array<{ id: string; quantity: number }>,
): { verifiedItems: VerifiedCartItem[]; total: number } {
  let catalog: CatalogProduct[] = [];
  if (configJson) {
    try {
      const parsed: unknown = JSON.parse(configJson);
      if (
        parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { products?: unknown }).products)
      ) {
        catalog = (parsed as { products: CatalogProduct[] }).products;
      }
    } catch {
      catalog = [];
    }
  }

  const verifiedItems: VerifiedCartItem[] = [];
  let total = 0;

  for (const item of clientItems) {
    const product = catalog.find((p) => String(p.id) === String(item.id));
    if (!product) continue;
    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const price = Math.max(0, Number(product.price) || 0);
    total += price * qty;
    const verified: VerifiedCartItem = {
      id: String(product.id),
      title: String(product.title ?? 'Item'),
      price,
      quantity: qty,
    };
    // Carry real catalog metadata through — never invent it downstream.
    if (typeof product.category === 'string') verified.category = product.category;
    if (typeof product.seller === 'string') verified.seller = product.seller;
    if (typeof product.type === 'string') verified.productType = product.type;
    if (typeof product.fulfillment === 'string') verified.fulfillment = product.fulfillment;
    if (typeof product.currency === 'string') verified.currency = product.currency;
    if (typeof product.available === 'boolean') verified.available = product.available;
    if (typeof product.description === 'string') verified.description = product.description;
    if (typeof product.fileId === 'string') verified.fileId = product.fileId;
    if (typeof product.fileUrl === 'string') verified.fileUrl = product.fileUrl;
    if (typeof product.deliveryText === 'string') verified.deliveryText = product.deliveryText;
    verifiedItems.push(verified);
  }

  if (verifiedItems.length === 0) {
    throw new Error('ORDER_NO_PRODUCTS');
  }
  return { verifiedItems, total };
}
