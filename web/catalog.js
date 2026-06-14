(function initLdxpCatalog(global) {
  "use strict";

  const SNAPSHOT_TYPE = "ldxp.catalog.snapshot";
  const SCHEMA_VERSION = 1;
  const WEB_SNAPSHOT_STORAGE_KEY = "ldxp-web-snapshot";

  function normalizeWhitespace(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function normalizeUrl(value) {
    const trimmed = String(value || "").trim();
    if (!trimmed) return "";
    try {
      const url = new URL(trimmed);
      if (url.protocol !== "https:" && url.protocol !== "http:") return "";
      url.hash = "";
      if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
      return url.href;
    } catch (_error) {
      return "";
    }
  }

  function normalizeNumber(value) {
    if (value === null || value === undefined || value === "") return "";
    const number = Number(value);
    return Number.isFinite(number) ? number : "";
  }

  function normalizeBoolean(value) {
    return value === true || value === "true" || value === 1 || value === "1";
  }

  function normalizeRating(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return "";
    return Math.max(1, Math.min(5, Math.round(number)));
  }

  function toTimestamp(value) {
    if (!value) return 0;
    const time = new Date(String(value).replace(" ", "T")).getTime();
    return Number.isNaN(time) ? 0 : time;
  }

  function compactObject(value) {
    return Object.entries(value).reduce((next, [key, entry]) => {
      if (entry === undefined || entry === null || entry === "") return next;
      next[key] = entry;
      return next;
    }, {});
  }

  function getItemId(type, url, fallback) {
    const normalizedUrl = normalizeUrl(url);
    if (normalizedUrl) return `${type}:${normalizedUrl.toLowerCase()}`;
    const fallbackText = normalizeWhitespace(fallback);
    return fallbackText ? `${type}:${fallbackText.toLowerCase()}` : "";
  }

  function normalizeSourceName(value, fallback) {
    return normalizeWhitespace(value) || fallback || "";
  }

  function normalizeStatus(stockCount, status) {
    const stock = Number(stockCount);
    if (Number.isFinite(stock)) return stock > 0 ? "in_stock" : "out_of_stock";
    return normalizeWhitespace(status) || "unknown";
  }

  function isInStock(product) {
    const stock = Number(product && product.stockCount);
    if (Number.isFinite(stock)) return stock > 0;
    return product && product.status === "in_stock";
  }

  function normalizeProduct(product, shop) {
    const sourceShop = shop || {};
    const itemUrl = normalizeUrl(product && (product.itemUrl || product.url || product.link));
    const shopUrl = normalizeUrl(
      (product && (product.shopUrl || product.shopLink)) || sourceShop.shopUrl || sourceShop.url || sourceShop.link
    );
    const name = normalizeWhitespace(product && (product.name || product.productName || product.title));
    const category = normalizeWhitespace(product && (product.category || product.categoryName));
    const stockCount = normalizeNumber(product && (product.stockCount ?? product.stock ?? product.stock_count));
    const status = normalizeStatus(stockCount, product && product.status);
    const shopName = normalizeWhitespace(
      (product && product.shopName) || sourceShop.shopName || sourceShop.name || sourceShop.nickname
    );
    const id = getItemId("product", itemUrl, product && product.id);

    return compactObject({
      id,
      type: "product",
      source: normalizeWhitespace(product && (product.source || sourceShop.source)),
      sourceName: normalizeSourceName(product && product.sourceName, sourceShop.sourceName),
      name,
      productName: name,
      url: itemUrl,
      itemUrl,
      shopName,
      shopUrl,
      telegram: normalizeWhitespace((product && product.telegram) || sourceShop.telegram),
      category,
      group: normalizeWhitespace(product && product.group),
      price: normalizeNumber(product && (product.price ?? product.real_price)),
      stockCount,
      salesCount: normalizeNumber(product && (product.salesCount ?? product.sales_count)),
      status,
      availabilityLabel:
        normalizeWhitespace(product && product.availabilityLabel) || (status === "in_stock" ? "in stock" : status === "out_of_stock" ? "out of stock" : ""),
      sourceUpdatedAt: normalizeWhitespace(
        (product && (product.sourceUpdatedAt || product.updatedAt || product.lastCheckedAt)) ||
          sourceShop.sourceUpdatedAt ||
          sourceShop.updatedAt ||
          sourceShop.lastCheckedAt
      ),
      lastCheckedAt: normalizeWhitespace(product && product.lastCheckedAt)
    });
  }

  function normalizeProducts(products, shop) {
    return (Array.isArray(products) ? products : [])
      .map((product) => normalizeProduct(product, shop))
      .filter((product) => product.id && product.itemUrl);
  }

  function normalizeShop(shop) {
    const shopUrl = normalizeUrl(shop && (shop.shopUrl || shop.url || shop.link));
    const products = normalizeProducts(
      Array.isArray(shop && shop.products) ? shop.products : shop && shop.productItems,
      shop
    );
    const shopName = normalizeWhitespace(shop && (shop.shopName || shop.name || shop.nickname)) || shopUrl || "Unnamed shop";
    const inStockProductCount = products.filter(isInStock).length;
    const focused = normalizeBoolean(shop && shop.focused);
    const anonymousRating = normalizeRating(shop && (shop.anonymousRating ?? shop.rating));
    const id = getItemId("shop", shopUrl, shop && (shop.id || shopName));

    return compactObject({
      id,
      type: "shop",
      source: normalizeWhitespace(shop && shop.source),
      sourceName: normalizeSourceName(shop && shop.sourceName),
      name: shopName,
      shopName,
      url: shopUrl,
      shopUrl,
      telegram: normalizeWhitespace(shop && shop.telegram),
      shopSellCount: normalizeNumber(shop && (shop.shopSellCount ?? shop.sellCount)),
      products,
      productCount: products.length || normalizeNumber(shop && shop.productCount),
      inStockProductCount: products.length ? inStockProductCount : normalizeNumber(shop && shop.inStockProductCount),
      status:
        products.length > 0
          ? inStockProductCount > 0
            ? "in_stock"
            : "out_of_stock"
          : normalizeWhitespace(shop && shop.status),
      availabilityLabel:
        products.length > 0
          ? inStockProductCount > 0
            ? `${inStockProductCount} in-stock products`
            : "No in-stock products"
          : normalizeWhitespace(shop && shop.availabilityLabel),
      focused: focused || undefined,
      anonymousRating,
      focusedAt: normalizeWhitespace(shop && shop.focusedAt),
      anonymousRatedAt: normalizeWhitespace(shop && shop.anonymousRatedAt),
      sourceUpdatedAt: normalizeWhitespace(shop && (shop.sourceUpdatedAt || shop.updatedAt)),
      lastCheckedAt: normalizeWhitespace(shop && shop.lastCheckedAt)
    });
  }

  function dedupeItems(items) {
    const byId = new Map();
    items.forEach((item) => {
      if (!item || !item.id) return;
      const existing = byId.get(item.id);
      if (!existing || toTimestamp(item.sourceUpdatedAt || item.lastCheckedAt) >= toTimestamp(existing.sourceUpdatedAt || existing.lastCheckedAt)) {
        byId.set(item.id, item);
      }
    });
    return Array.from(byId.values());
  }

  function normalizeItemsPayload(payload) {
    const rawItems = Array.isArray(payload) ? payload : payload && payload.items;
    if (Array.isArray(rawItems) && rawItems.some((item) => item && item.type)) {
      return dedupeItems(
        rawItems
          .map((item) => {
            if (item.type === "product") return normalizeProduct(item);
            if (item.type === "shop") return normalizeShop(item);
            return null;
          })
          .filter(Boolean)
      );
    }

    const shops = Array.isArray(payload && payload.shops) ? payload.shops : Array.isArray(payload) ? payload : [];
    const items = [];
    shops.forEach((shop) => {
      const normalizedShop = normalizeShop(shop);
      if (normalizedShop.id) items.push(normalizedShop);
      (normalizedShop.products || []).forEach((product) => items.push(product));
    });
    return dedupeItems(items);
  }

  function getAllProducts(items) {
    const products = [];
    (Array.isArray(items) ? items : []).forEach((item) => {
      if (item.type === "product") products.push(item);
      if (item.type === "shop") products.push(...(Array.isArray(item.products) ? item.products : []));
    });
    return dedupeItems(products);
  }

  function summarizeItems(items) {
    const shops = (Array.isArray(items) ? items : []).filter((item) => item.type === "shop");
    const products = getAllProducts(items);
    const inStockProducts = products.filter(isInStock);
    return {
      shops: shops.length,
      products: products.length,
      inStockProducts: inStockProducts.length,
      outOfStockProducts: products.length - inStockProducts.length
    };
  }

  function buildSnapshot(items, options = {}) {
    const normalizedItems = normalizeItemsPayload({ items });
    const createdAt = options.createdAt || new Date().toISOString();
    return {
      schemaVersion: SCHEMA_VERSION,
      type: SNAPSHOT_TYPE,
      createdAt,
      source: options.source || "ldxptoken",
      sourceName: options.sourceName || "LDXP Token",
      summary: summarizeItems(normalizedItems),
      items: normalizedItems
    };
  }

  function isCatalogSnapshot(payload) {
    return Boolean(payload && payload.type === SNAPSHOT_TYPE && Number(payload.schemaVersion) >= 1 && Array.isArray(payload.items));
  }

  global.LdxpCatalog = {
    SNAPSHOT_TYPE,
    SCHEMA_VERSION,
    WEB_SNAPSHOT_STORAGE_KEY,
    buildSnapshot,
    getAllProducts,
    getItemId,
    isCatalogSnapshot,
    normalizeItemsPayload,
    normalizeNumber,
    normalizeUrl,
    normalizeWhitespace,
    summarizeItems
  };
})(window);
