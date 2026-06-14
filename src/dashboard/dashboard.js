(function initDashboard() {
  "use strict";

  const DIRECTORY_API_URL = "https://ldxp.qizhang.org/api/shops";
  const DIRECTORY_SOURCE = "ldxp.qizhang.org";
  const WEB_SNAPSHOT_SOURCE = "ldxptoken-extension";
  const WEB_SNAPSHOT_SOURCE_NAME = "LDXP Token extension dashboard";
  const DEFAULT_CATEGORY_ID = "gpt-plus";
  const PRODUCT_RENDER_LIMIT = 160;
  const SELLER_RENDER_LIMIT = 8;
  const SHOP_RENDER_LIMIT = 16;
  const OUT_OF_STOCK_RENDER_LIMIT = 18;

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

  const CSV_HEADERS = [
    ["shopName", "店铺名称"],
    ["shopUrl", "店铺链接"],
    ["orderId", "订单ID"],
    ["orderDate", "订单日期"],
    ["productName", "商品名"],
    ["productUrl", "商品链接"],
    ["expireAt", "过期时间"],
    ["validityDays", "有效天数"],
    ["cardSecretRaw", "卡密"],
    ["merchantContact", "商家联系方式"],
    ["notes", "备注"],
    ["sourceResultUrl", "卡密结果页链接"],
    ["updatedAt", "更新时间"]
  ];

  let currentOrders = [];
  let currentWatchItems = [];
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

  function csvCell(value) {
    return `"${String(value ?? "").replace(/"/g, '""')}"`;
  }

  function getCategoryById(categoryId) {
    return PRODUCT_CATEGORIES.find((category) => category.id === categoryId) || PRODUCT_CATEGORIES[0];
  }

  function getWatchId(type, url) {
    return window.LdxpStorage.getWatchItemId({ type, url });
  }

  function inferProductGroup(name, category, group) {
    if (group) return String(group);
    const text = `${name || ""} ${category || ""}`.toLowerCase();
    if (/(gpt|gbd|chatgpt|openai|codex|\bplus\b|\bteam\b)/i.test(text)) return "GPT/Codex";
    if (/gemini|google ai/i.test(text)) return "Gemini";
    if (/claude|anthropic/i.test(text)) return "Claude 中转";
    return "其它";
  }

  function getProductText(product) {
    return [product.name, product.productName, product.category, product.group, product.shopName, product.itemUrl, product.url]
      .join(" ")
      .toLowerCase();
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
    return Number.isFinite(stock) && stock > 0;
  }

  function isOutOfStock(product) {
    const stock = Number(product.stockCount);
    if (Number.isFinite(stock)) return stock <= 0;
    return product.status === "out_of_stock" || /无库存|缺货|暂无/.test(product.availabilityLabel || "");
  }

  function getShopRating(shop) {
    const rating = Number(shop.anonymousRating);
    if (!Number.isFinite(rating)) return 0;
    return Math.max(0, Math.min(5, Math.round(rating)));
  }

  function getShopRatingLabel(shop) {
    const rating = getShopRating(shop);
    return rating ? `匿名评分 ${rating}/5` : "未评分";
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

  function compareShops(left, right) {
    return (
      Number(Boolean(right.focused)) - Number(Boolean(left.focused)) ||
      getShopRating(right) - getShopRating(left) ||
      Number(right.inStockProductCount || 0) - Number(left.inStockProductCount || 0) ||
      Number(right.shopSellCount || 0) - Number(left.shopSellCount || 0) ||
      String(left.shopName || left.name || "").localeCompare(String(right.shopName || right.name || ""), "zh-CN")
    );
  }

  function normalizeDirectoryProduct(product, shop, checkedAt) {
    const name = normalizeWhitespace(product.name);
    const itemUrl = normalizeUrl(product.itemUrl || product.url || product.link);
    const shopUrl = normalizeUrl(product.shopUrl || shop.shopUrl || shop.url || shop.link);
    const category = normalizeWhitespace(product.category);
    const group = inferProductGroup(name, category, product.group);
    const stockCount = normalizeNumber(product.stockCount);

    return withFixedCategory({
      id: getWatchId("product", itemUrl),
      type: "product",
      source: DIRECTORY_SOURCE,
      sourceName: "卡网店铺收录",
      name,
      productName: name,
      url: itemUrl,
      itemUrl,
      shopName: normalizeWhitespace(shop.shopName),
      shopUrl,
      telegram: normalizeWhitespace(shop.telegram),
      category,
      group,
      price: normalizeNumber(product.price),
      stockCount,
      salesCount: normalizeNumber(product.salesCount),
      status: Number(stockCount) > 0 ? "in_stock" : "out_of_stock",
      availabilityLabel: Number(stockCount) > 0 ? "有货" : "无库存",
      sourceUpdatedAt: shop.updatedAt || "",
      lastCheckedAt: checkedAt
    });
  }

  function normalizeDirectoryShop(shop, products, checkedAt) {
    const shopUrl = normalizeUrl(shop.shopUrl || shop.url || shop.link);
    const inStockProducts = products.filter(isInStock);
    const shopName = normalizeWhitespace(shop.shopName) || shopUrl || "未命名店铺";

    return {
      id: getWatchId("shop", shopUrl),
      type: "shop",
      source: DIRECTORY_SOURCE,
      sourceName: "卡网店铺收录",
      name: shopName,
      shopName,
      url: shopUrl,
      shopUrl,
      telegram: normalizeWhitespace(shop.telegram),
      shopSellCount: normalizeNumber(shop.shopSellCount),
      products,
      productCount: products.length,
      inStockProductCount: inStockProducts.length,
      status: inStockProducts.length > 0 ? "in_stock" : "out_of_stock",
      availabilityLabel: inStockProducts.length > 0 ? `${inStockProducts.length} 个有货商品` : "暂无有货商品",
      notes: normalizeWhitespace(shop.notes),
      sourceUpdatedAt: shop.updatedAt || "",
      lastCheckedAt: checkedAt
    };
  }

  function normalizeDirectoryPayload(shops) {
    const checkedAt = new Date().toISOString();
    const items = [];

    (Array.isArray(shops) ? shops : []).forEach((shop) => {
      const products = (Array.isArray(shop.productItems) ? shop.productItems : [])
        .map((product) => normalizeDirectoryProduct(product, shop, checkedAt))
        .filter((product) => product.id && product.itemUrl);

      items.push(normalizeDirectoryShop(shop, products, checkedAt));
      products.forEach((product) => items.push(product));
    });

    return items.filter((item) => item.id);
  }

  async function syncDirectorySource() {
    setSourceStatus("正在刷新收集站...");
    const response = await fetch(DIRECTORY_API_URL, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "读取收集站失败");

    const items = normalizeDirectoryPayload(data.shops);
    await window.LdxpStorage.saveWatchItems(items);
    const shopCount = items.filter((item) => item.type === "shop").length;
    const productCount = items.filter((item) => item.type === "product").length;
    setSourceStatus(`已同步 ${shopCount} 店铺 / ${productCount} 商品`);
  }

  function setSourceStatus(message) {
    document.querySelector("[data-source-status]").textContent = message || "";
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
      salesCount: normalizeNumber(item.salesCount),
      status: item.status || "",
      availabilityLabel: item.availabilityLabel || "",
      source: item.source || "",
      sourceUpdatedAt: item.sourceUpdatedAt || item.lastCheckedAt || item.updatedAt || "",
      focusedShop: Boolean(shop && shop.focused),
      shopRating: shop ? getShopRating(shop) : 0
    });
  }

  function productFromShopProduct(product, shop) {
    return withFixedCategory({
      ...product,
      id: product.id || getWatchId("product", product.itemUrl),
      name: product.productName || product.name || "未命名商品",
      itemUrl: normalizeUrl(product.itemUrl || product.url),
      shopName: product.shopName || shop.shopName || shop.name || "",
      shopUrl: normalizeUrl(product.shopUrl || shop.shopUrl || shop.url),
      source: product.source || shop.source || "",
      sourceUpdatedAt: product.sourceUpdatedAt || shop.sourceUpdatedAt || shop.lastCheckedAt || "",
      focusedShop: Boolean(shop.focused),
      shopRating: getShopRating(shop)
    });
  }

  function findWatchShopByUrl(shopUrl) {
    const normalized = normalizeUrl(shopUrl);
    if (!normalized) return null;
    return currentWatchItems.find((item) => item.type === "shop" && normalizeUrl(item.shopUrl || item.url) === normalized) || null;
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

  function getInStockProducts(allProducts = getAllProducts(currentWatchItems)) {
    return allProducts
      .filter(isInStock)
      .filter((product) => !focusOnly || product.focusedShop);
  }

  function getOutOfStockProducts(allProducts = getAllProducts(currentWatchItems)) {
    return allProducts
      .filter(isOutOfStock)
      .filter((product) => !focusOnly || product.focusedShop)
      .sort((a, b) => toTimestamp(b.sourceUpdatedAt) - toTimestamp(a.sourceUpdatedAt) || String(a.name || "").localeCompare(String(b.name || ""), "zh-CN"));
  }

  function hasFocusedShop() {
    return currentWatchItems.some((item) => item.type === "shop" && item.focused);
  }

  function getCategoryStats(products) {
    return PRODUCT_CATEGORIES.map((category) => {
      const categoryProducts = products.filter((product) => product.categoryId === category.id).sort(compareProducts);
      return {
        ...category,
        count: categoryProducts.length,
        cheapest: categoryProducts[0]
      };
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

  function groupByOrderShop(orders) {
    const groups = new Map();
    orders.forEach((order) => {
      const key = order.shopUrl || order.shopName || "未命名店铺";
      const current = groups.get(key) || {
        shopName: order.shopName || "未命名店铺",
        shopUrl: order.shopUrl || "",
        count: 0,
        totalDays: 0,
        daysCount: 0,
        latestOrderTime: 0,
        latestOrderDate: ""
      };

      const days = Number(order.validityDays);
      current.count += 1;
      if (!Number.isNaN(days)) {
        current.totalDays += days;
        current.daysCount += 1;
      }

      const orderTime = toTimestamp(order.orderDate);
      if (orderTime >= current.latestOrderTime) {
        current.latestOrderTime = orderTime;
        current.latestOrderDate = order.orderDate || "";
      }

      groups.set(key, current);
    });

    return Array.from(groups.values()).sort((a, b) => b.latestOrderTime - a.latestOrderTime);
  }

  function renderMetrics(products, outOfStockProducts, allProducts) {
    const shops = currentWatchItems.filter((item) => item.type === "shop");
    const focusedShops = shops.filter((shop) => shop.focused);
    document.querySelector("[data-total-watch-shops]").textContent = String(shops.length);
    document.querySelector("[data-total-watch-products]").textContent = String(allProducts.length);
    document.querySelector("[data-total-in-stock]").textContent = String(products.length);
    document.querySelector("[data-total-out-of-stock]").textContent = String(outOfStockProducts.length);
    document.querySelector("[data-total-orders]").textContent = String(currentOrders.length);
    document.querySelector("[data-focus-only]").checked = focusOnly;
    document.querySelector("[data-focus-only]").disabled = focusedShops.length === 0;
  }

  function renderCategories(products) {
    const list = document.querySelector("[data-category-list]");
    const stats = getCategoryStats(products);
    list.innerHTML = "";

    stats.forEach((category) => {
      const button = document.createElement("button");
      button.className = `category-row${category.id === activeCategoryId ? " is-active" : ""}`;
      button.type = "button";
      button.dataset.categoryId = category.id;
      button.innerHTML = `
        <span>
          <strong>${escapeHtml(category.label)}</strong>
          <small>${category.count} 个有货</small>
        </span>
        <em>${category.cheapest ? escapeHtml(formatPrice(category.cheapest.price)) : "-"}</em>
      `;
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

    document.querySelector("[data-active-category-title]").textContent = category.label;
    document.querySelector("[data-active-category-summary]").textContent = `${activeProducts.length} 个有货商品，按价格从低到高`;

    const node = document.querySelector("[data-best-offer]");
    if (!cheapest) {
      node.innerHTML = `<p class="empty-state">当前分类暂无有货商品。</p>`;
      return;
    }

    node.innerHTML = `
      <div>
        <span>本分类最低价</span>
        <strong>${renderLinkedText(cheapest.name, cheapest.itemUrl)}</strong>
        <p>${escapeHtml(formatPrice(cheapest.price))} · 库存 ${escapeHtml(cheapest.stockCount)} · ${renderLinkedText(
          cheapest.shopName || "-",
          cheapest.shopUrl
        )}</p>
      </div>
      <button class="primary-button" type="button" ${cheapest.itemUrl ? "" : "disabled"}>打开商品</button>
    `;
    node.querySelector("button").addEventListener("click", () => {
      if (cheapest.itemUrl) window.open(cheapest.itemUrl, "_blank", "noopener");
    });
  }

  function renderProducts(products) {
    const tbody = document.querySelector("[data-product-table]");
    const empty = document.querySelector("[data-product-empty]");
    const activeProducts = getActiveProducts(products).slice(0, PRODUCT_RENDER_LIMIT);

    tbody.innerHTML = "";
    empty.hidden = activeProducts.length > 0;

    activeProducts.forEach((product) => {
      const row = document.createElement("tr");
      row.innerHTML = `
        <td>
          <strong>${renderLinkedText(product.name, product.itemUrl)}</strong>
          <span>${escapeHtml(product.category || product.group || "-")}</span>
        </td>
        <td>${escapeHtml(formatPrice(product.price))}</td>
        <td>${escapeHtml(product.stockCount)}</td>
        <td>
          <strong>${renderLinkedText(product.shopName || "-", product.shopUrl)}</strong>
        </td>
        <td>${escapeHtml(formatDate(product.sourceUpdatedAt))}</td>
        <td><button class="table-button" type="button" ${product.itemUrl ? "" : "disabled"}>打开</button></td>
      `;
      row.querySelector("button").addEventListener("click", () => {
        if (product.itemUrl) window.open(product.itemUrl, "_blank", "noopener");
      });
      tbody.appendChild(row);
    });
  }

  async function toggleFocusedShop(shop) {
    const nextFocused = !shop.focused;
    await window.LdxpStorage.saveWatchItem({
      ...shop,
      focused: nextFocused,
      focusedAt: nextFocused ? new Date().toISOString() : ""
    });
    await readLocalState();
    renderAll();
  }

  async function setShopRating(shop, rating) {
    const nextRating = getShopRating(shop) === rating ? 0 : rating;
    await window.LdxpStorage.saveWatchItem({
      ...shop,
      anonymousRating: nextRating,
      anonymousRatedAt: nextRating ? new Date().toISOString() : ""
    });
    await readLocalState();
    renderAll();
  }

  function renderRatingButtons(shop) {
    const rating = getShopRating(shop);
    return [1, 2, 3, 4, 5]
      .map(
        (score) => `
          <button class="rating-button${score <= rating ? " is-selected" : ""}" type="button" data-rating="${score}" title="匿名评分 ${score}/5">
            ${score}
          </button>
        `
      )
      .join("");
  }

  function bindShopActions(row, shop) {
    row.querySelector("[data-focus]").addEventListener("click", () => toggleFocusedShop(shop));
    row.querySelector("[data-open]").addEventListener("click", () => {
      const url = normalizeUrl(shop.shopUrl || shop.url);
      if (url) window.open(url, "_blank", "noopener");
    });
    row.querySelectorAll("[data-rating]").forEach((button) => {
      button.addEventListener("click", () => setShopRating(shop, Number(button.dataset.rating)));
    });
  }

  function renderPriorityShops() {
    const shops = currentWatchItems
      .filter((item) => item.type === "shop")
      .sort(compareShops)
      .slice(0, SELLER_RENDER_LIMIT);

    const list = document.querySelector("[data-priority-shop-list]");
    const empty = document.querySelector("[data-priority-shop-empty]");
    list.innerHTML = "";
    empty.hidden = shops.length > 0;

    shops.forEach((shop) => {
      const shopUrl = normalizeUrl(shop.shopUrl || shop.url);
      const row = document.createElement("article");
      row.className = `compact-row${shop.focused ? " is-focused" : ""}`;
      row.innerHTML = `
        <div>
          <strong>${renderLinkedText(shop.shopName || shop.name, shopUrl)}</strong>
          <span>${shop.focused ? "重点 · " : ""}${escapeHtml(getShopRatingLabel(shop))} · ${escapeHtml(
            shop.availabilityLabel || "-"
          )}</span>
        </div>
        <div class="row-actions">
          <button class="table-button" type="button" data-focus>${shop.focused ? "取消重点" : "重点"}</button>
          <button class="table-button" type="button" data-open ${shopUrl ? "" : "disabled"}>打开</button>
        </div>
        <div class="rating-control" aria-label="本地匿名评分">${renderRatingButtons(shop)}</div>
      `;
      bindShopActions(row, shop);
      list.appendChild(row);
    });
  }

  function renderOutOfStockLinks(products) {
    const list = document.querySelector("[data-out-of-stock-list]");
    const empty = document.querySelector("[data-out-of-stock-empty]");
    const visibleProducts = products.slice(0, OUT_OF_STOCK_RENDER_LIMIT);

    list.innerHTML = "";
    empty.hidden = visibleProducts.length > 0;

    visibleProducts.forEach((product) => {
      const row = document.createElement("article");
      row.className = "compact-row is-out-of-stock";
      row.innerHTML = `
        <div>
          <strong>${renderLinkedText(product.name, product.itemUrl)}</strong>
          <span>${renderLinkedText(product.shopName || "-", product.shopUrl)} · ${escapeHtml(product.availabilityLabel || "无库存")} · 更新 ${escapeHtml(
            formatDate(product.sourceUpdatedAt)
          )}</span>
        </div>
        <button class="table-button" type="button" ${product.itemUrl ? "" : "disabled"}>打开</button>
      `;
      row.querySelector("button").addEventListener("click", () => {
        if (product.itemUrl) window.open(product.itemUrl, "_blank", "noopener");
      });
      list.appendChild(row);
    });
  }

  function renderOrderShops() {
    const shops = groupByOrderShop(currentOrders.filter((order) => order.shopName || order.shopUrl)).slice(0, SHOP_RENDER_LIMIT);
    const list = document.querySelector("[data-order-shop-list]");
    const empty = document.querySelector("[data-order-shop-empty]");
    list.innerHTML = "";
    empty.hidden = shops.length > 0;

    shops.forEach((shop) => {
      const avg = shop.daysCount ? Math.round(shop.totalDays / shop.daysCount) : "-";
      const shopUrl = normalizeUrl(shop.shopUrl);
      const row = document.createElement("article");
      row.className = "compact-row";
      row.innerHTML = `
        <div>
          <strong>${renderLinkedText(shop.shopName, shopUrl)}</strong>
          <span>${shop.count} 次购买 · 平均 ${avg} 天 · 最近 ${escapeHtml(shop.latestOrderDate || "-")}</span>
        </div>
        <button class="table-button" type="button" ${shopUrl ? "" : "disabled"}>打开</button>
      `;
      row.querySelector("button").addEventListener("click", () => {
        if (shopUrl) window.open(shopUrl, "_blank", "noopener");
      });
      list.appendChild(row);
    });
  }

  function renderAll() {
    if (focusOnly && !hasFocusedShop()) focusOnly = false;
    const allProducts = getAllProducts(currentWatchItems);
    const products = getInStockProducts(allProducts);
    const outOfStockProducts = getOutOfStockProducts(allProducts);
    renderMetrics(products, outOfStockProducts, allProducts);
    renderCategories(products);
    renderBestOffer(products);
    renderProducts(products);
    renderPriorityShops();
    renderOutOfStockLinks(outOfStockProducts);
    renderOrderShops();
  }

  function exportCsv() {
    if (!currentOrders.length) return;
    if (!window.confirm("导出的 CSV 包含卡密和商家联系方式等敏感信息。确认导出？")) return;

    const rows = [
      CSV_HEADERS.map(([, label]) => csvCell(label)).join(","),
      ...currentOrders.map((order) => CSV_HEADERS.map(([key]) => csvCell(order[key])).join(","))
    ];
    const blob = new Blob([`\uFEFF${rows.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ldxp-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function getCatalog() {
    if (!window.LdxpCatalog || typeof window.LdxpCatalog.buildSnapshot !== "function") {
      throw new Error("网页快照协议未加载");
    }
    return window.LdxpCatalog;
  }

  function buildWebSnapshot() {
    // Only watchItems are exported; order/card/query-assist data stays local to the extension.
    return getCatalog().buildSnapshot(currentWatchItems, {
      source: WEB_SNAPSHOT_SOURCE,
      sourceName: WEB_SNAPSHOT_SOURCE_NAME
    });
  }

  function getWebSnapshotCache(snapshot) {
    return {
      schemaVersion: snapshot.schemaVersion,
      type: snapshot.type,
      updatedAt: snapshot.createdAt,
      source: snapshot.source,
      sourceName: snapshot.sourceName,
      summary: snapshot.summary,
      items: snapshot.items
    };
  }

  function downloadJson(filename, payload) {
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function syncWebSnapshot() {
    if (!currentWatchItems.length) {
      setSourceStatus("暂无收集数据可同步");
      return;
    }

    try {
      const catalog = getCatalog();
      const snapshot = buildWebSnapshot();
      localStorage.setItem(catalog.WEB_SNAPSHOT_STORAGE_KEY, JSON.stringify(getWebSnapshotCache(snapshot)));
      setSourceStatus(`已同步网页快照 ${snapshot.summary.shops} 店铺 / ${snapshot.summary.products} 商品`);

      if (window.chrome && window.chrome.runtime && typeof window.chrome.runtime.getURL === "function") {
        window.open(window.chrome.runtime.getURL("web/index.html"), "_blank", "noopener");
      }
    } catch (error) {
      setSourceStatus(error.message || "网页快照同步失败");
    }
  }

  function exportWebSnapshot() {
    if (!currentWatchItems.length) {
      setSourceStatus("暂无收集数据可导出");
      return;
    }

    try {
      const snapshot = buildWebSnapshot();
      downloadJson(`ldxp-web-snapshot-${new Date().toISOString().slice(0, 10)}.json`, snapshot);
      setSourceStatus(`已导出网页 JSON ${snapshot.summary.shops} 店铺 / ${snapshot.summary.products} 商品`);
    } catch (error) {
      setSourceStatus(error.message || "网页 JSON 导出失败");
    }
  }

  async function readLocalState() {
    const allOrders = await window.LdxpStorage.getOrders();
    const allWatchItems = await window.LdxpStorage.getWatchItems();
    currentOrders = Object.values(allOrders).sort((a, b) => toTimestamp(b.orderDate) - toTimestamp(a.orderDate));
    currentWatchItems = Object.values(allWatchItems);
  }

  async function load(syncSource = false) {
    await readLocalState();
    renderAll();

    if (!syncSource) {
      const latestSourceTime = Math.max(
        0,
        ...currentWatchItems.filter((item) => item.source === DIRECTORY_SOURCE).map((item) => toTimestamp(item.lastCheckedAt))
      );
      setSourceStatus(latestSourceTime ? `本地快照 ${formatDate(latestSourceTime)}` : "尚未同步收集站");
      return;
    }

    try {
      await syncDirectorySource();
      await readLocalState();
      renderAll();
    } catch (error) {
      setSourceStatus(error.message || "收集站刷新失败");
    }
  }

  document.querySelector("[data-refresh]").addEventListener("click", () => load(true));
  document.querySelector("[data-export]").addEventListener("click", exportCsv);
  document.querySelector("[data-sync-web]").addEventListener("click", syncWebSnapshot);
  document.querySelector("[data-export-web]").addEventListener("click", exportWebSnapshot);
  document.querySelector("[data-open-order]").addEventListener("click", () => {
    window.open("https://pay.ldxp.cn/order", "_blank", "noopener");
  });
  document.querySelector("[data-product-query]").addEventListener("input", (event) => {
    productQuery = event.target.value;
    renderAll();
  });
  document.querySelector("[data-focus-only]").addEventListener("change", (event) => {
    focusOnly = event.target.checked;
    renderAll();
  });

  load(false).then(() => load(true));
})();
