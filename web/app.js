(function initCheapFinder() {
  "use strict";

  const DIRECTORY_API_URL = "https://ldxp.qizhang.org/api/shops";
  const STATIC_SNAPSHOT_URL = "data/shops.json";
  const SNAPSHOT_KEY = window.LdxpCatalog?.WEB_SNAPSHOT_STORAGE_KEY || "ldxp-web-snapshot";
  const PREFERENCES_KEY = "ldxp-web-shop-preferences";
  const DEFAULT_CATEGORY_ID = "gpt-plus";
  const PRODUCT_RENDER_LIMIT = 160;
  const SELLER_RENDER_LIMIT = 10;
  const OUT_RENDER_LIMIT = 24;

  const PRODUCT_CATEGORIES = [
    { id: "gpt-free", label: "GPT Free/日抛" },
    { id: "gpt-plus", label: "GPT Plus" },
    { id: "gpt-team", label: "GPT Team" },
    { id: "gpt-recharge", label: "GPT 充值" },
    { id: "sms", label: "接码" },
    { id: "claude", label: "Claude" },
    { id: "relay", label: "中转/额度" },
    { id: "gemini", label: "Gemini" },
    { id: "other", label: "其它" }
  ];

  let currentItems = [];
  let shopPreferences = readJson(PREFERENCES_KEY, {});
  let activeCategoryId = DEFAULT_CATEGORY_ID;
  let productQuery = "";
  let focusOnly = false;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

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

  function renderLinkedText(label, url) {
    const text = escapeHtml(label || "-");
    const safeUrl = normalizeUrl(url);
    const title = escapeHtml(label || "-");
    if (!safeUrl) return `<span class="text-link text-link--missing" title="${title}">${text}</span>`;
    return `<a class="text-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener" title="${title}">${text}</a>`;
  }

  function normalizeNumber(value) {
    if (value === null || value === undefined || value === "") return "";
    const number = Number(value);
    return Number.isFinite(number) ? number : "";
  }

  function toTimestamp(value) {
    if (!value) return 0;
    const time = new Date(String(value).replace(" ", "T")).getTime();
    return Number.isNaN(time) ? 0 : time;
  }

  function formatPrice(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "-";
    return `¥${number.toFixed(number % 1 === 0 ? 0 : 2)}`;
  }

  function formatDate(value) {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(
      date.getHours()
    ).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function getCategoryById(categoryId) {
    return PRODUCT_CATEGORIES.find((category) => category.id === categoryId) || PRODUCT_CATEGORIES[0];
  }

  function getProductText(product) {
    return [product.name, product.productName, product.category, product.group, product.shopName, product.itemUrl, product.url].join(" ").toLowerCase();
  }

  function hasAny(text, terms) {
    return terms.some((term) => text.includes(term));
  }

  function hasAnyRegex(text, rules) {
    return rules.some((rule) => rule.test(text));
  }

  function isGptText(text) {
    return hasAnyRegex(text, [/\bgpt\b/i, /\bgbd\b/i, /chatgpt/i, /openai/i, /codex/i]);
  }

  function inferProductGroup(name, category, group) {
    if (group) return String(group);
    const text = `${name || ""} ${category || ""}`.toLowerCase();
    if (/(gpt|gbd|chatgpt|openai|codex|\bplus\b|\bteam\b)/i.test(text)) return "GPT/Codex";
    if (/gemini|google ai/i.test(text)) return "Gemini";
    if (/claude|anthropic/i.test(text)) return "Claude 中转";
    return "其它";
  }

  function inferFixedCategory(product) {
    const nameText = [product.name, product.productName].join(" ").toLowerCase();
    const categoryText = String(product.category || "").toLowerCase();
    const groupText = String(product.group || "").toLowerCase();
    const text = getProductText(product);
    const nameGpt = isGptText(nameText);
    const categoryGpt = isGptText(categoryText) && !hasAny(categoryText, ["可注册"]);
    const gpt = nameGpt || categoryGpt;

    if (hasAny(nameText, ["教程", "邀请", "邀请码", "补差价", "测试商品", "下单前"])) return getCategoryById("other");
    if (hasAny(nameText, ["接码", "短信", "验证码", "手机验证", "手机号", "实卡", "号码", "sms"])) return getCategoryById("sms");
    if (hasAny(categoryText, ["接码"]) && hasAny(nameText, ["google", "gmail", "paypal", "pp", "codex", "gpt", "openai", "claude", "cursor"])) {
      return getCategoryById("sms");
    }
    if (hasAny(nameText, ["中转", "额度", "api key", "apikey", "api-key", "余额充值", "额度卡", "生图卡", "令牌", "token模型"])) {
      return getCategoryById("relay");
    }
    if (hasAny(categoryText, ["中转", "额度"]) && hasAny(nameText, ["卡", "额度", "充值", "api", "余额"])) return getCategoryById("relay");
    if (hasAny(nameText, ["gemini", "google ai"])) return getCategoryById("gemini");
    if (hasAny(nameText, ["claude", "anthropic"]) || groupText.includes("claude")) return getCategoryById("claude");
    if (gpt && hasAnyRegex(text, [/\bteam\b/i, /\bbusiness\b/i, /席位/i])) return getCategoryById("gpt-team");
    if (
      gpt &&
      (hasAnyRegex(nameText, [/\bfree\b/i, /普号/i, /白号/i, /日抛/i, /小时/i, /账密/i, /\brt\b/i, /未授权/i, /非\s*plus/i]) ||
        hasAny(nameText, ["不含plus", "无plus"]))
    ) {
      return getCategoryById("gpt-free");
    }
    if (gpt && hasAnyRegex(nameText, [/\bplus\b/i, /plus月卡/i, /plus\s*授权/i])) return getCategoryById("gpt-plus");
    if (gpt && hasAny(nameText, ["充值", "直充", "代充", "订阅", "兑换码", "cdk", "卡冲", "内购", "pro", "5x", "20x"])) {
      return getCategoryById("gpt-recharge");
    }
    if (gpt) return getCategoryById("gpt-free");
    return getCategoryById("other");
  }

  function withFixedCategory(product) {
    const category = inferFixedCategory(product);
    return {
      ...product,
      categoryId: category.id,
      categoryLabel: category.label
    };
  }

  function isInStock(product) {
    const stock = Number(product.stockCount);
    if (Number.isFinite(stock)) return stock > 0;
    return product.status === "in_stock";
  }

  function isOutOfStock(product) {
    const stock = Number(product.stockCount);
    if (Number.isFinite(stock)) return stock <= 0;
    return product.status === "out_of_stock" || /无库存|缺货|暂无/.test(product.availabilityLabel || "");
  }

  function compareProducts(left, right) {
    const leftPrice = Number(left.price);
    const rightPrice = Number(right.price);
    return (
      (Number.isFinite(leftPrice) ? leftPrice : Number.POSITIVE_INFINITY) -
        (Number.isFinite(rightPrice) ? rightPrice : Number.POSITIVE_INFINITY) ||
      Number(right.stockCount || 0) - Number(left.stockCount || 0) ||
      String(left.name || "").localeCompare(String(right.name || ""), "zh-CN")
    );
  }

  function normalizeDirectoryProduct(product, shop, checkedAt) {
    const name = normalizeWhitespace(product.name || product.productName);
    const itemUrl = normalizeUrl(product.itemUrl || product.url || product.link);
    const shopUrl = normalizeUrl(shop.shopUrl || shop.url || shop.link);
    const category = normalizeWhitespace(product.category || product.categoryName);
    const group = inferProductGroup(name, category, product.group);
    const stockCount = normalizeNumber(product.stockCount ?? product.stock ?? product.stock_count);

    return withFixedCategory({
      id: itemUrl ? `product:${itemUrl.toLowerCase()}` : normalizeWhitespace(product.id),
      type: "product",
      source: "static",
      name,
      productName: name,
      url: itemUrl,
      itemUrl,
      shopName: normalizeWhitespace(shop.shopName || shop.name || shop.nickname),
      shopUrl,
      category,
      group,
      price: normalizeNumber(product.price ?? product.real_price),
      stockCount,
      salesCount: normalizeNumber(product.salesCount ?? product.sales_count),
      status: Number(stockCount) > 0 ? "in_stock" : "out_of_stock",
      availabilityLabel: Number(stockCount) > 0 ? "有货" : "无库存",
      sourceUpdatedAt: shop.updatedAt || product.updatedAt || checkedAt,
      lastCheckedAt: checkedAt
    });
  }

  function normalizeDirectoryShop(shop, products, checkedAt) {
    const shopUrl = normalizeUrl(shop.shopUrl || shop.url || shop.link);
    const inStockCount = products.filter(isInStock).length;
    const shopName = normalizeWhitespace(shop.shopName || shop.name || shop.nickname) || shopUrl || "未命名店铺";

    return {
      id: shopUrl ? `shop:${shopUrl.toLowerCase()}` : normalizeWhitespace(shop.id || shopName),
      type: "shop",
      source: "static",
      name: shopName,
      shopName,
      url: shopUrl,
      shopUrl,
      telegram: normalizeWhitespace(shop.telegram),
      shopSellCount: normalizeNumber(shop.shopSellCount ?? shop.sellCount),
      products,
      productCount: products.length,
      inStockProductCount: inStockCount,
      status: inStockCount > 0 ? "in_stock" : "out_of_stock",
      availabilityLabel: inStockCount > 0 ? `${inStockCount} 个有货商品` : "暂无有货商品",
      sourceUpdatedAt: shop.updatedAt || checkedAt,
      lastCheckedAt: checkedAt
    };
  }

  function normalizeCatalogProduct(product) {
    const name = normalizeWhitespace(product.productName || product.name);
    const itemUrl = normalizeUrl(product.itemUrl || product.url);
    const shopUrl = normalizeUrl(product.shopUrl);
    const category = normalizeWhitespace(product.category);
    return withFixedCategory({
      ...product,
      id: product.id || (itemUrl ? `product:${itemUrl.toLowerCase()}` : ""),
      type: "product",
      name: name || "未命名商品",
      productName: name || "未命名商品",
      url: itemUrl,
      itemUrl,
      shopName: normalizeWhitespace(product.shopName),
      shopUrl,
      category,
      group: inferProductGroup(name, category, product.group),
      price: normalizeNumber(product.price),
      stockCount: normalizeNumber(product.stockCount),
      salesCount: normalizeNumber(product.salesCount),
      sourceUpdatedAt: product.sourceUpdatedAt || product.lastCheckedAt || product.updatedAt || "",
      lastCheckedAt: product.lastCheckedAt || ""
    });
  }

  function normalizeCatalogShop(shop) {
    const shopUrl = normalizeUrl(shop.shopUrl || shop.url);
    const products = (Array.isArray(shop.products) ? shop.products : []).map(normalizeCatalogProduct).filter((product) => product.id && product.itemUrl);
    const inStockCount = products.filter(isInStock).length;
    const shopName = normalizeWhitespace(shop.shopName || shop.name) || shopUrl || "未命名店铺";
    return {
      ...shop,
      id: shop.id || (shopUrl ? `shop:${shopUrl.toLowerCase()}` : normalizeWhitespace(shopName)),
      type: "shop",
      name: shopName,
      shopName,
      url: shopUrl,
      shopUrl,
      products,
      productCount: products.length || normalizeNumber(shop.productCount),
      inStockProductCount: products.length ? inStockCount : normalizeNumber(shop.inStockProductCount),
      sourceUpdatedAt: shop.sourceUpdatedAt || shop.lastCheckedAt || shop.updatedAt || "",
      lastCheckedAt: shop.lastCheckedAt || ""
    };
  }

  function normalizeCatalogItems(items) {
    return (Array.isArray(items) ? items : [])
      .map((item) => {
        if (item.type === "product") return normalizeCatalogProduct(item);
        if (item.type === "shop") return normalizeCatalogShop(item);
        return null;
      })
      .filter((item) => item && item.id);
  }

  function normalizePayload(payload) {
    if (window.LdxpCatalog && typeof window.LdxpCatalog.normalizeItemsPayload === "function") {
      return normalizeCatalogItems(window.LdxpCatalog.normalizeItemsPayload(payload));
    }

    const checkedAt = new Date().toISOString();
    const rawItems = Array.isArray(payload) ? payload : payload.items;
    if (Array.isArray(rawItems) && rawItems.some((item) => item && item.type)) {
      return normalizeCatalogItems(rawItems);
    }

    const shops = Array.isArray(payload?.shops) ? payload.shops : Array.isArray(payload) ? payload : [];
    const items = [];
    shops.forEach((shop) => {
      const products = (Array.isArray(shop.productItems) ? shop.productItems : Array.isArray(shop.products) ? shop.products : [])
        .map((product) => normalizeDirectoryProduct(product, shop, checkedAt))
        .filter((product) => product.id && product.itemUrl);

      items.push(normalizeDirectoryShop(shop, products, checkedAt));
      products.forEach((product) => items.push(product));
    });

    return items.filter((item) => item.id);
  }

  function getShopKey(shop) {
    const url = normalizeUrl(shop.shopUrl || shop.url);
    return url || shop.id || normalizeWhitespace(shop.shopName || shop.name);
  }

  function getShopPreferences(shop) {
    const stored = shopPreferences[getShopKey(shop)];
    if (stored) return stored;
    const rating = Number(shop.anonymousRating ?? shop.rating);
    return {
      focused: Boolean(shop.focused),
      rating: Number.isFinite(rating) ? rating : 0
    };
  }

  function getShopRating(shop) {
    const rating = Number(getShopPreferences(shop).rating);
    if (!Number.isFinite(rating)) return 0;
    return Math.max(0, Math.min(5, Math.round(rating)));
  }

  function isFocusedShop(shop) {
    return Boolean(getShopPreferences(shop).focused);
  }

  function getShopRatingLabel(shop) {
    const rating = getShopRating(shop);
    return rating ? `匿名评分 ${rating}/5` : "未评分";
  }

  function compareShops(left, right) {
    return (
      Number(isFocusedShop(right)) - Number(isFocusedShop(left)) ||
      getShopRating(right) - getShopRating(left) ||
      Number(right.inStockProductCount || 0) - Number(left.inStockProductCount || 0) ||
      Number(right.shopSellCount || 0) - Number(left.shopSellCount || 0) ||
      String(left.shopName || left.name || "").localeCompare(String(right.shopName || right.name || ""), "zh-CN")
    );
  }

  function findWatchShopByUrl(shopUrl) {
    const normalized = normalizeUrl(shopUrl);
    if (!normalized) return null;
    return currentItems.find((item) => item.type === "shop" && normalizeUrl(item.shopUrl || item.url) === normalized) || null;
  }

  function productFromWatchProduct(item) {
    const shop = findWatchShopByUrl(item.shopUrl);
    return withFixedCategory({
      id: item.id,
      name: item.productName || item.name || "未命名商品",
      itemUrl: normalizeUrl(item.itemUrl || item.url),
      shopName: item.shopName || "",
      shopUrl: normalizeUrl(item.shopUrl),
      category: item.category || "",
      group: inferProductGroup(item.productName || item.name, item.category, item.group),
      price: normalizeNumber(item.price),
      stockCount: normalizeNumber(item.stockCount),
      status: item.status || "",
      availabilityLabel: item.availabilityLabel || "",
      sourceUpdatedAt: item.sourceUpdatedAt || item.lastCheckedAt || item.updatedAt || "",
      focusedShop: Boolean(shop && isFocusedShop(shop))
    });
  }

  function productFromShopProduct(product, shop) {
    return withFixedCategory({
      ...product,
      id: product.id || `product:${normalizeUrl(product.itemUrl || product.url).toLowerCase()}`,
      name: product.productName || product.name || "未命名商品",
      itemUrl: normalizeUrl(product.itemUrl || product.url),
      shopName: product.shopName || shop.shopName || shop.name || "",
      shopUrl: normalizeUrl(product.shopUrl || shop.shopUrl || shop.url),
      sourceUpdatedAt: product.sourceUpdatedAt || shop.sourceUpdatedAt || shop.lastCheckedAt || "",
      focusedShop: isFocusedShop(shop)
    });
  }

  function getAllProducts(items) {
    const productsByUrl = new Map();
    const addProduct = (product) => {
      const key = normalizeUrl(product.itemUrl) || product.id || `${product.shopName}:${product.name}`;
      if (!key) return;
      const existing = productsByUrl.get(key);
      if (!existing || toTimestamp(product.sourceUpdatedAt) >= toTimestamp(existing.sourceUpdatedAt)) {
        productsByUrl.set(key, product);
      }
    };

    items.forEach((item) => {
      if (item.type === "product") addProduct(productFromWatchProduct(item));
      if (item.type === "shop") {
        (Array.isArray(item.products) ? item.products : []).forEach((product) => addProduct(productFromShopProduct(product, item)));
      }
    });

    return Array.from(productsByUrl.values());
  }

  function getFilteredProducts(products) {
    return products.filter(isInStock).filter((product) => !focusOnly || product.focusedShop);
  }

  function getOutOfStockProducts(products) {
    return products
      .filter(isOutOfStock)
      .filter((product) => !focusOnly || product.focusedShop)
      .sort((a, b) => toTimestamp(b.sourceUpdatedAt) - toTimestamp(a.sourceUpdatedAt) || String(a.name || "").localeCompare(String(b.name || ""), "zh-CN"));
  }

  function getCategoryStats(products) {
    return PRODUCT_CATEGORIES.map((category) => {
      const categoryProducts = products.filter((product) => product.categoryId === category.id).sort(compareProducts);
      return { ...category, count: categoryProducts.length, cheapest: categoryProducts[0] };
    });
  }

  function getActiveProducts(products) {
    const query = productQuery.trim().toLowerCase();
    return products
      .filter((product) => product.categoryId === activeCategoryId)
      .filter((product) => {
        if (!query) return true;
        return query.split(/\s+/).every((term) => getProductText(product).includes(term));
      })
      .sort(compareProducts);
  }

  function renderAll() {
    if (focusOnly && !currentItems.some((item) => item.type === "shop" && isFocusedShop(item))) focusOnly = false;
    const allProducts = getAllProducts(currentItems);
    const inStockProducts = getFilteredProducts(allProducts);
    const outProducts = getOutOfStockProducts(allProducts);
    const shops = currentItems.filter((item) => item.type === "shop");

    document.querySelector("[data-total-shops]").textContent = String(shops.length);
    document.querySelector("[data-total-products]").textContent = String(allProducts.length);
    document.querySelector("[data-total-in-stock]").textContent = String(inStockProducts.length);
    document.querySelector("[data-total-out-of-stock]").textContent = String(outProducts.length);
    document.querySelector("[data-focus-only]").checked = focusOnly;
    document.querySelector("[data-focus-only]").disabled = !shops.some(isFocusedShop);

    renderCategories(inStockProducts);
    renderBestOffer(inStockProducts);
    renderProducts(inStockProducts);
    renderSellers(shops);
    renderOutOfStock(outProducts);
  }

  function renderCategories(products) {
    const list = document.querySelector("[data-category-list]");
    list.innerHTML = "";
    getCategoryStats(products).forEach((category) => {
      const button = document.createElement("button");
      button.className = `category-row${category.id === activeCategoryId ? " is-active" : ""}`;
      button.type = "button";
      button.innerHTML = `<span><strong>${escapeHtml(category.label)}</strong><small>${category.count} 个有货</small></span><em>${
        category.cheapest ? escapeHtml(formatPrice(category.cheapest.price)) : "-"
      }</em>`;
      button.addEventListener("click", () => {
        activeCategoryId = category.id;
        renderAll();
      });
      list.appendChild(button);
    });
  }

  function renderBestOffer(products) {
    const category = getCategoryById(activeCategoryId);
    const activeProducts = getActiveProducts(products);
    const cheapest = activeProducts[0];
    const node = document.querySelector("[data-best-offer]");
    document.querySelector("[data-active-title]").textContent = category.label;
    document.querySelector("[data-active-summary]").textContent = `${activeProducts.length} 个有货商品，按价格从低到高`;

    if (!cheapest) {
      node.innerHTML = `<p class="empty-state">当前分类暂无有货商品。</p>`;
      return;
    }

    node.innerHTML = `<div><span>本分类最低价</span><strong>${renderLinkedText(cheapest.name, cheapest.itemUrl)}</strong><p>${escapeHtml(
      formatPrice(cheapest.price)
    )} · 库存 ${escapeHtml(cheapest.stockCount)} · ${renderLinkedText(
      cheapest.shopName || "-",
      cheapest.shopUrl
    )}</p></div><button class="primary-button" type="button" ${
      cheapest.itemUrl ? "" : "disabled"
    }>打开商品</button>`;
    node.querySelector("button").addEventListener("click", () => openSafe(cheapest.itemUrl));
  }

  function renderProducts(products) {
    const tbody = document.querySelector("[data-product-table]");
    const empty = document.querySelector("[data-product-empty]");
    const activeProducts = getActiveProducts(products).slice(0, PRODUCT_RENDER_LIMIT);
    tbody.innerHTML = "";
    empty.hidden = activeProducts.length > 0;

    activeProducts.forEach((product) => {
      const row = document.createElement("tr");
      row.innerHTML = `<td><strong>${renderLinkedText(product.name, product.itemUrl)}</strong><span>${escapeHtml(
        product.category || product.group || "-"
      )}</span></td><td>${escapeHtml(formatPrice(product.price))}</td><td>${escapeHtml(product.stockCount)}</td><td><strong title="${escapeHtml(
        product.shopName || "-"
      )}">${renderLinkedText(product.shopName || "-", product.shopUrl)}</strong></td><td>${escapeHtml(formatDate(product.sourceUpdatedAt))}</td><td><button class="table-button" type="button" ${
        product.itemUrl ? "" : "disabled"
      }>打开</button></td>`;
      row.querySelector("button").addEventListener("click", () => openSafe(product.itemUrl));
      tbody.appendChild(row);
    });
  }

  function renderRatingButtons(shop) {
    const rating = getShopRating(shop);
    return [1, 2, 3, 4, 5]
      .map((score) => `<button class="rating-button${score <= rating ? " is-selected" : ""}" type="button" data-rating="${score}" title="匿名评分 ${score}/5">${score}</button>`)
      .join("");
  }

  function saveShopPreference(shop, patch) {
    const key = getShopKey(shop);
    shopPreferences[key] = { ...(shopPreferences[key] || {}), ...patch, updatedAt: new Date().toISOString() };
    if (shopPreferences[key].rating === 0) delete shopPreferences[key].rating;
    writeJson(PREFERENCES_KEY, shopPreferences);
    renderAll();
  }

  function renderSellers(shops) {
    const sellers = shops.sort(compareShops).slice(0, SELLER_RENDER_LIMIT);
    const list = document.querySelector("[data-seller-list]");
    const empty = document.querySelector("[data-seller-empty]");
    list.innerHTML = "";
    empty.hidden = sellers.length > 0;

    sellers.forEach((shop) => {
      const focused = isFocusedShop(shop);
      const shopUrl = normalizeUrl(shop.shopUrl || shop.url);
      const row = document.createElement("article");
      row.className = `seller-row${focused ? " is-focused" : ""}`;
      row.innerHTML = `<div><strong>${renderLinkedText(shop.shopName || shop.name, shopUrl)}</strong><span>${
        focused ? "关注 · " : ""
      }${escapeHtml(getShopRatingLabel(shop))} · ${escapeHtml(shop.availabilityLabel || "-")}</span></div><div class="row-actions"><button class="table-button" type="button" data-focus>${
        focused ? "取消关注" : "关注"
      }</button><button class="table-button" type="button" data-open ${shopUrl ? "" : "disabled"}>打开</button></div><div class="rating-control" aria-label="本地匿名评分">${renderRatingButtons(
        shop
      )}</div>`;
      row.querySelector("[data-focus]").addEventListener("click", () => saveShopPreference(shop, { focused: !focused }));
      row.querySelector("[data-open]").addEventListener("click", () => openSafe(shopUrl));
      row.querySelectorAll("[data-rating]").forEach((button) => {
        button.addEventListener("click", () => {
          const nextRating = getShopRating(shop) === Number(button.dataset.rating) ? 0 : Number(button.dataset.rating);
          saveShopPreference(shop, { rating: nextRating });
        });
      });
      list.appendChild(row);
    });
  }

  function renderOutOfStock(products) {
    const list = document.querySelector("[data-out-list]");
    const empty = document.querySelector("[data-out-empty]");
    const visibleProducts = products.slice(0, OUT_RENDER_LIMIT);
    list.innerHTML = "";
    empty.hidden = visibleProducts.length > 0;

    visibleProducts.forEach((product) => {
      const row = document.createElement("article");
      row.className = "link-row is-out";
      row.innerHTML = `<div><strong>${renderLinkedText(product.name, product.itemUrl)}</strong><span>${renderLinkedText(
        product.shopName || "-",
        product.shopUrl
      )} · ${escapeHtml(product.availabilityLabel || "无库存")} · 更新 ${escapeHtml(
        formatDate(product.sourceUpdatedAt)
      )}</span></div><button class="table-button" type="button" ${product.itemUrl ? "" : "disabled"}>打开</button>`;
      row.querySelector("button").addEventListener("click", () => openSafe(product.itemUrl));
      list.appendChild(row);
    });
  }

  function openSafe(value) {
    const url = normalizeUrl(value);
    if (url) window.open(url, "_blank", "noopener");
  }

  function setStatus(message) {
    document.querySelector("[data-status]").textContent = message || "";
  }

  function getItemSummary(items) {
    if (window.LdxpCatalog && typeof window.LdxpCatalog.summarizeItems === "function") {
      return window.LdxpCatalog.summarizeItems(items);
    }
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

  function writeSnapshotCache(items, options = {}) {
    const updatedAt = options.updatedAt || new Date().toISOString();
    if (window.LdxpCatalog && typeof window.LdxpCatalog.buildSnapshot === "function") {
      const snapshot = window.LdxpCatalog.buildSnapshot(items, {
        createdAt: updatedAt,
        source: options.source || "ldxp-web",
        sourceName: options.sourceName || "LDXP Cheap Finder"
      });
      writeJson(SNAPSHOT_KEY, { ...snapshot, updatedAt });
      return;
    }
    writeJson(SNAPSHOT_KEY, { updatedAt, items });
  }

  function getItemKey(item) {
    const type = item && item.type ? item.type : "item";
    const url = normalizeUrl(type === "shop" ? item.shopUrl || item.url : item.itemUrl || item.url);
    if (url) return `${type}:${url.toLowerCase()}`;
    return item && item.id ? String(item.id) : `${type}:${normalizeWhitespace(item && (item.name || item.shopName))}`;
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object || {}, key);
  }

  function itemTimestamp(item) {
    return toTimestamp(item && (item.sourceUpdatedAt || item.lastCheckedAt || item.updatedAt));
  }

  function mergeItem(existing, incoming) {
    const incomingIsNewer = itemTimestamp(incoming) >= itemTimestamp(existing);
    const merged = incomingIsNewer ? { ...existing, ...incoming } : { ...incoming, ...existing };

    if (existing.type === "shop" && incoming.type === "shop") {
      merged.products = mergeItems(existing.products || [], incoming.products || []);
      ["focused", "focusedAt", "anonymousRating", "anonymousRatedAt"].forEach((key) => {
        if (!hasOwn(incoming, key) && hasOwn(existing, key)) merged[key] = existing[key];
      });
    }

    return merged;
  }

  function mergeItems(existingItems, incomingItems) {
    const byKey = new Map();
    (Array.isArray(existingItems) ? existingItems : []).forEach((item) => {
      const key = getItemKey(item);
      if (key) byKey.set(key, item);
    });
    (Array.isArray(incomingItems) ? incomingItems : []).forEach((item) => {
      const key = getItemKey(item);
      if (!key) return;
      byKey.set(key, byKey.has(key) ? mergeItem(byKey.get(key), item) : item);
    });
    return Array.from(byKey.values());
  }

  function loadCachedSnapshot() {
    const cached = readJson(SNAPSHOT_KEY, null);
    if (!cached || !Array.isArray(cached.items)) return false;
    const items = normalizePayload(cached);
    if (!items.length) return false;
    currentItems = items;
    renderAll();
    setStatus(`${cached.sourceName || "本地缓存"} ${formatDate(cached.updatedAt || cached.createdAt)}`);
    return true;
  }

  async function loadStaticSnapshot() {
    setStatus("正在读取静态快照...");
    try {
      const response = await fetch(STATIC_SNAPSHOT_URL, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "静态快照读取失败");
      const items = normalizePayload(payload);
      currentItems = items;
      writeSnapshotCache(items, { source: "static", sourceName: "静态快照" });
      renderAll();
      const summary = getItemSummary(items);
      setStatus(`静态快照 ${summary.shops} 店铺 / ${summary.products} 商品`);
      return true;
    } catch (error) {
      renderAll();
      setStatus(`静态快照读取失败：${error.message || "文件不可用"}`);
      return false;
    }
  }

  async function refreshDirectory() {
    setStatus("正在刷新公开收集站...");
    try {
      const response = await fetch(DIRECTORY_API_URL, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "读取失败");
      const items = normalizePayload(payload);
      currentItems = mergeItems(currentItems, items);
      writeSnapshotCache(currentItems, { source: "ldxp-web", sourceName: "LDXP Cheap Finder" });
      renderAll();
      const summary = getItemSummary(currentItems);
      setStatus(`已同步 ${summary.shops} 店铺 / ${summary.products} 商品`);
    } catch (error) {
      if (!currentItems.length) renderAll();
      setStatus(currentItems.length ? `在线刷新失败，继续使用当前数据：${error.message || "网络不可用"}` : `刷新失败：${error.message || "请导入 JSON"}`);
    }
  }

  async function importJsonFile(file) {
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const items = normalizePayload(payload);
      currentItems = items;
      writeSnapshotCache(items, {
        source: payload.source || "import",
        sourceName: payload.sourceName || "导入 JSON"
      });
      renderAll();
      const summary = getItemSummary(items);
      setStatus(`已导入 ${summary.shops} 店铺 / ${summary.products} 商品`);
    } catch (error) {
      setStatus(`导入失败：${error.message || "JSON 格式不正确"}`);
    }
  }

  document.querySelector("[data-refresh]").addEventListener("click", refreshDirectory);
  document.querySelector("[data-import]").addEventListener("click", () => document.querySelector("[data-import-file]").click());
  document.querySelector("[data-import-file]").addEventListener("change", (event) => importJsonFile(event.target.files[0]));
  document.querySelector("[data-query]").addEventListener("input", (event) => {
    productQuery = event.target.value;
    renderAll();
  });
  document.querySelector("[data-focus-only]").addEventListener("change", (event) => {
    focusOnly = event.target.checked;
    renderAll();
  });

  async function boot() {
    if (!loadCachedSnapshot()) await loadStaticSnapshot();
    refreshDirectory();
  }

  boot();
})();
