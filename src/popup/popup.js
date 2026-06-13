(function initPopup() {
  "use strict";

  const DIRECTORY_API_URL = "https://ldxp.qizhang.org/api/shops";
  const DIRECTORY_SOURCE = "ldxp.qizhang.org";
  const WATCH_RENDER_LIMIT = 14;
  const SHOP_RENDER_LIMIT = 10;
  const DEFAULT_CATEGORY_ID = "gpt-plus";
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
  let watchQuery = "";
  let activeCategoryId = DEFAULT_CATEGORY_ID;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function csvCell(value) {
    return `"${String(value ?? "").replace(/"/g, '""')}"`;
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

  function toTimestamp(dateText) {
    if (!dateText) return 0;
    const normalized = String(dateText).replace(" ", "T");
    const time = new Date(normalized).getTime();
    return Number.isNaN(time) ? 0 : time;
  }

  function normalizeNumber(value) {
    if (value === null || value === undefined || value === "") return "";
    const number = Number(value);
    return Number.isFinite(number) ? number : "";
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

  function getCategoryById(categoryId) {
    return PRODUCT_CATEGORIES.find((category) => category.id === categoryId) || PRODUCT_CATEGORIES[0];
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
    const text = getProductText(product);
    const gpt = isGptText(text);

    if (hasAny(text, ["接码", "短信", "验证码", "手机验证", "手机号", "实卡", "号码", "sms"])) return getCategoryById("sms");
    if (hasAny(text, ["中转", "额度", "api key", "apikey", "api-key", "余额充值", "额度卡", "生图卡", "令牌", "token模型"])) {
      return getCategoryById("relay");
    }
    if (hasAny(text, ["gemini", "google ai"])) return getCategoryById("gemini");
    if (hasAny(text, ["claude", "anthropic"])) return getCategoryById("claude");

    if (gpt && hasAnyRegex(text, [/\bteam\b/i, /\bbusiness\b/i, /席位/i])) return getCategoryById("gpt-team");
    if (gpt && hasAnyRegex(text, [/\bplus\b/i, /plus月卡/i, /plus\s*授权/i])) return getCategoryById("gpt-plus");
    if (gpt && hasAnyRegex(text, [/\bfree\b/i, /普号/i, /白号/i, /日抛/i, /小时/i, /账密/i, /\brt\b/i, /未授权/i])) {
      return getCategoryById("gpt-free");
    }
    if (gpt && hasAny(text, ["充值", "直充", "代充", "订阅", "兑换码", "cdk", "卡冲", "内购", "pro", "5x", "20x"])) {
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

  function normalizeDirectoryProduct(product, shop, checkedAt) {
    const name = normalizeWhitespace(product.name);
    const itemUrl = normalizeUrl(product.itemUrl);
    const shopUrl = normalizeUrl(shop.shopUrl);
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
    const shopUrl = normalizeUrl(shop.shopUrl);
    const inStockCount = products.filter((product) => isKnownInStock(product)).length;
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
      productsInStock: Array.isArray(shop.productsInStock) ? shop.productsInStock.map(normalizeWhitespace).filter(Boolean) : [],
      products,
      productCount: products.length,
      inStockProductCount: inStockCount,
      status: inStockCount > 0 ? "in_stock" : "out_of_stock",
      availabilityLabel: inStockCount > 0 ? `${inStockCount} 个有货商品` : "暂无有货商品",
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

  async function syncDirectorySource(silent = false) {
    setSourceStatus(silent ? "正在同步收集站..." : "正在刷新收集站...");

    try {
      const response = await fetch(DIRECTORY_API_URL, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "读取收集站失败");

      const items = normalizeDirectoryPayload(data.shops);
      await window.LdxpStorage.saveWatchItems(items);

      const shopCount = items.filter((item) => item.type === "shop").length;
      const productCount = items.filter((item) => item.type === "product").length;
      setSourceStatus(`已同步 ${shopCount} 店铺 / ${productCount} 商品`);
      return items;
    } catch (error) {
      setSourceStatus(error.message || "收集站刷新失败");
      return [];
    }
  }

  function setSourceStatus(message) {
    const node = document.querySelector("[data-source-status]");
    if (node) node.textContent = message || "";
  }

  function groupByShop(orders) {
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
        latestOrderDate: "",
        latestDays: "",
        orders: []
      };

      const days = Number(order.validityDays);
      current.count += 1;
      if (!Number.isNaN(days)) {
        current.totalDays += days;
        current.daysCount += 1;
        if (toTimestamp(order.orderDate) >= current.latestOrderTime) current.latestDays = days;
      }

      const orderTime = toTimestamp(order.orderDate);
      if (orderTime >= current.latestOrderTime) {
        current.latestOrderTime = orderTime;
        current.latestOrderDate = order.orderDate || "";
      }

      current.orders.push(order);
      groups.set(key, current);
    });

    return Array.from(groups.values()).sort((a, b) => b.latestOrderTime - a.latestOrderTime);
  }

  function productFromWatchProduct(item) {
    return {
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
      sourceUpdatedAt: item.sourceUpdatedAt || item.lastCheckedAt || item.updatedAt || ""
    };
  }

  function productFromShopProduct(product, shop) {
    return {
      ...product,
      id: product.id || getWatchId("product", product.itemUrl),
      name: product.productName || product.name || "未命名商品",
      itemUrl: normalizeUrl(product.itemUrl || product.url),
      shopName: product.shopName || shop.shopName || shop.name || "",
      shopUrl: normalizeUrl(product.shopUrl || shop.shopUrl || shop.url),
      source: product.source || shop.source || "",
      sourceUpdatedAt: product.sourceUpdatedAt || shop.sourceUpdatedAt || shop.lastCheckedAt || ""
    };
  }

  function getAllProducts(items) {
    const productsByUrl = new Map();
    const addProduct = (product) => {
      const key = normalizeUrl(product.itemUrl) || product.id || `${product.shopName}:${product.name}`;
      if (!key) return;

      const existing = productsByUrl.get(key);
      if (!existing) {
        productsByUrl.set(key, product);
        return;
      }

      const existingStock = Number(existing.stockCount);
      const nextStock = Number(product.stockCount);
      const shouldReplace =
        (!Number.isFinite(existingStock) && Number.isFinite(nextStock)) ||
        (isKnownInStock(product) && !isKnownInStock(existing)) ||
        toTimestamp(product.sourceUpdatedAt) > toTimestamp(existing.sourceUpdatedAt);
      productsByUrl.set(key, shouldReplace ? { ...existing, ...product } : { ...product, ...existing });
    };

    items.forEach((item) => {
      if (item.type === "product") addProduct(productFromWatchProduct(item));
      if (item.type === "shop") {
        (Array.isArray(item.products) ? item.products : []).forEach((product) => addProduct(productFromShopProduct(product, item)));
      }
    });

    return Array.from(productsByUrl.values());
  }

  function isKnownInStock(product) {
    const stock = Number(product.stockCount);
    if (Number.isFinite(stock)) return stock > 0;
    return product.status === "in_stock";
  }

  function isPotentiallyAvailable(product) {
    return isKnownInStock(product) || product.status === "listed";
  }

  function isGptProduct(product) {
    const text = `${product.name || ""} ${product.category || ""} ${product.group || ""}`.toLowerCase();
    return product.group === "GPT/Codex" || /(gpt|gbd|chatgpt|openai|codex|\bplus\b|\bteam\b)/i.test(text);
  }

  function matchesWatchQuery(product) {
    const query = watchQuery.trim().toLowerCase();
    if (!query) return true;
    const text = [product.name, product.shopName, product.category, product.group, product.itemUrl].join(" ").toLowerCase();
    return query.split(/\s+/).every((term) => text.includes(term));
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

  function getCheapestGptProduct(products) {
    return products
      .filter((product) => isGptProduct(product) && isKnownInStock(product) && Number.isFinite(Number(product.price)))
      .sort(compareProducts)[0];
  }

  function renderMetrics(orders, shops, products) {
    const cheapest = getCheapestGptProduct(products);
    document.querySelector("[data-total-orders]").textContent = String(orders.length);
    document.querySelector("[data-total-shops]").textContent = String(shops.length);
    document.querySelector("[data-total-watch-products]").textContent = String(products.length);
    document.querySelector("[data-lowest-gpt]").textContent = cheapest ? formatPrice(cheapest.price) : "-";
  }

  function renderBestOffer(products) {
    const node = document.querySelector("[data-best-offer]");
    const cheapest = getCheapestGptProduct(products);
    if (!cheapest) {
      node.innerHTML = `<p class="empty-state">暂无有库存的 GPT/Codex 商品。</p>`;
      return;
    }

    node.innerHTML = `
      <div>
        <span>最低可买</span>
        <strong title="${escapeHtml(cheapest.name)}">${escapeHtml(cheapest.name)}</strong>
        <p>${escapeHtml(formatPrice(cheapest.price))} · ${escapeHtml(formatStock(cheapest))} · ${escapeHtml(cheapest.shopName || "-")}</p>
      </div>
      <button class="plain-button" type="button" ${cheapest.itemUrl ? "" : "disabled"}>打开</button>
    `;
    node.querySelector("button").addEventListener("click", () => {
      if (cheapest.itemUrl) window.open(cheapest.itemUrl, "_blank", "noopener");
    });
  }

  function formatStock(product) {
    const stock = Number(product.stockCount);
    if (Number.isFinite(stock)) return `库存 ${stock}`;
    return product.status === "listed" ? "库存待确认" : product.availabilityLabel || "库存未知";
  }

  function renderWatchProducts(products) {
    const list = document.querySelector("[data-watch-list]");
    const empty = document.querySelector("[data-watch-empty]");
    const visibleProducts = products
      .filter(isPotentiallyAvailable)
      .filter((product) => (watchQuery ? matchesWatchQuery(product) : isGptProduct(product)))
      .sort(compareProducts)
      .slice(0, WATCH_RENDER_LIMIT);

    list.innerHTML = "";
    empty.hidden = visibleProducts.length > 0;

    visibleProducts.forEach((product) => {
      const row = document.createElement("article");
      row.className = "watch-row";
      row.innerHTML = `
        <div>
          <h3 class="watch-row__name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</h3>
          <p class="watch-row__meta">
            ${escapeHtml(formatPrice(product.price))} · ${escapeHtml(formatStock(product))} · ${escapeHtml(product.shopName || "-")}
          </p>
        </div>
        <button class="plain-button" type="button" ${product.itemUrl ? "" : "disabled"}>打开</button>
      `;
      row.querySelector("button").addEventListener("click", () => {
        if (product.itemUrl) window.open(product.itemUrl, "_blank", "noopener");
      });
      list.appendChild(row);
    });
  }

  function renderWatchShops(items) {
    const shops = items
      .filter((item) => item.type === "shop")
      .sort((a, b) => {
        return (
          Number(b.inStockProductCount || 0) - Number(a.inStockProductCount || 0) ||
          toTimestamp(b.sourceUpdatedAt || b.lastCheckedAt) - toTimestamp(a.sourceUpdatedAt || a.lastCheckedAt)
        );
      })
      .slice(0, SHOP_RENDER_LIMIT);

    const list = document.querySelector("[data-watch-shop-list]");
    const empty = document.querySelector("[data-watch-shop-empty]");
    list.innerHTML = "";
    empty.hidden = shops.length > 0;

    shops.forEach((shop) => {
      const shopUrl = normalizeUrl(shop.shopUrl || shop.url);
      const row = document.createElement("article");
      row.className = "watch-row";
      row.innerHTML = `
        <div>
          <h3 class="watch-row__name" title="${escapeHtml(shop.shopName || shop.name)}">${escapeHtml(shop.shopName || shop.name)}</h3>
          <p class="watch-row__meta">
            ${escapeHtml(shop.availabilityLabel || "-")} · 更新 ${escapeHtml(formatDate(shop.sourceUpdatedAt || shop.lastCheckedAt))}
          </p>
        </div>
        <button class="plain-button" type="button" ${shopUrl ? "" : "disabled"}>打开</button>
      `;
      row.querySelector("button").addEventListener("click", () => {
        if (shopUrl) window.open(shopUrl, "_blank", "noopener");
      });
      list.appendChild(row);
    });
  }

  function renderShops(shops) {
    const list = document.querySelector("[data-shop-list]");
    const empty = document.querySelector("[data-empty]");
    list.innerHTML = "";
    empty.hidden = shops.length > 0;

    shops.forEach((shop) => {
      const shopUrl = normalizeUrl(shop.shopUrl);
      const row = document.createElement("article");
      row.className = "shop-row";
      row.innerHTML = `
        <div>
          <h3 class="shop-row__name" title="${escapeHtml(shop.shopName)}">${escapeHtml(shop.shopName)}</h3>
          <p class="shop-row__meta">
            ${shop.count} 次 · 平均 ${shop.daysCount ? Math.round(shop.totalDays / shop.daysCount) : "-"} 天 · 最近 ${escapeHtml(shop.latestOrderDate || "-")}
          </p>
        </div>
        <button class="plain-button" type="button" ${shopUrl ? "" : "disabled"}>打开</button>
      `;

      row.querySelector("button").addEventListener("click", () => {
        if (shopUrl) window.open(shopUrl, "_blank", "noopener");
      });
      list.appendChild(row);
    });
  }

  function renderAll() {
    const registeredOrders = currentOrders.filter((order) => order.shopName || order.shopUrl);
    const orderShops = groupByShop(registeredOrders);
    const products = getAllProducts(currentWatchItems);

    renderMetrics(currentOrders, orderShops, products);
    renderBestOffer(products);
    renderWatchProducts(products);
    renderWatchShops(currentWatchItems);
    renderShops(orderShops);
  }

  function exportCsv(orders) {
    if (!orders.length) return;
    if (!window.confirm("导出的 CSV 包含卡密和商家联系方式等敏感信息。确认导出？")) return;

    const rows = [
      CSV_HEADERS.map(([, label]) => csvCell(label)).join(","),
      ...orders.map((order) => CSV_HEADERS.map(([key]) => csvCell(order[key])).join(","))
    ];
    const blob = new Blob([`\uFEFF${rows.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `ldxp-orders-${stamp}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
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

    if (syncSource) {
      await syncDirectorySource(true);
      await readLocalState();
      renderAll();
      return;
    }

    const latestSourceTime = Math.max(
      0,
      ...currentWatchItems.filter((item) => item.source === DIRECTORY_SOURCE).map((item) => toTimestamp(item.lastCheckedAt))
    );
    setSourceStatus(latestSourceTime ? `本地快照 ${formatDate(latestSourceTime)}` : "尚未同步收集站");
  }

  document.querySelector("[data-refresh]").addEventListener("click", () => load(true));
  document.querySelector("[data-sync-directory]").addEventListener("click", () => load(true));
  document.querySelector("[data-watch-query]").addEventListener("input", (event) => {
    watchQuery = event.target.value;
    renderAll();
  });
  document.querySelector("[data-export]").onclick = () => exportCsv(currentOrders);

  load(false)
    .then(() => load(true))
    .catch((error) => {
      setSourceStatus(error.message || "加载失败");
    });
})();
