(function initLdxpOrderRegistrar() {
  "use strict";

  if (window.__ldxpOrderRegistrarLoaded) return;
  window.__ldxpOrderRegistrarLoaded = true;

  const ORDER_ID_RE = /\bLD\d{6}[A-Z0-9]{5,}\b/i;
  const DATE_RE = /(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})(?:日)?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/;
  const ENHANCED_ATTR = "data-ldxp-enhanced";
  const QUERY_ASSIST_INPUT_SELECTOR = "input:not([type='hidden']):not([type='checkbox']):not([type='radio']), textarea";

  let orders = {};
  let orderMetadata = {};
  let orderMetadataKey = "";
  let orderMetadataPromise = null;
  let queryAssist = {};
  let queryAssistPromise = null;
  let queryAssistSaveTimer = null;
  let pendingQueryAssistValues = {};
  let activeOrder = null;
  let drawer = null;
  let watchPanel = null;
  let observer = null;
  let enhanceTimer = null;
  let queryAssistFillTimer = null;
  let routeTimer = null;
  let lastUrl = location.href;

  function isOrderPageLike() {
    if (location.hostname === "pay.ldxp.cn") {
      return location.pathname === "/order" || location.pathname === "/order/";
    }
    return ORDER_ID_RE.test(document.body ? document.body.innerText : "");
  }

  function isWatchablePageLike() {
    if (document.body?.dataset.ldxpWatchFixture) return true;
    if (location.hostname !== "pay.ldxp.cn") return false;
    return location.pathname.startsWith("/item/") || location.pathname.startsWith("/shop/");
  }

  function isSupportedPageLike() {
    return isOrderPageLike() || isWatchablePageLike();
  }

  function normalizeWhitespace(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function getElementText(element) {
    if (!element) return "";
    const rawText = element.innerText || element.textContent || "";
    const extensionText = Array.from(element.querySelectorAll?.(".ldxp-order-panel, .ldxp-drawer") || [])
      .map((node) => node.innerText || node.textContent || "")
      .join(" ");
    return normalizeWhitespace(extensionText ? rawText.replace(extensionText, " ") : rawText);
  }

  function normalizeDateTime(text) {
    const match = String(text || "").match(DATE_RE);
    if (!match) return "";
    const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")} ${hour.padStart(2, "0")}:${minute}:${second}`;
  }

  function toDateOnly(value) {
    const normalized = normalizeDateTime(value);
    return normalized ? normalized.slice(0, 10) : "";
  }

  function calculateValidityDays(orderDate, expireAt) {
    const startDate = toDateOnly(orderDate);
    if (!startDate || !expireAt) return "";

    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${expireAt}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";

    return Math.round((end.getTime() - start.getTime()) / 86400000);
  }

  function isExpired(record) {
    const expireAt = toDateOnly(record && record.expireAt);
    if (!expireAt) return false;

    const expiryEnd = new Date(`${expireAt}T23:59:59`);
    return !Number.isNaN(expiryEnd.getTime()) && expiryEnd.getTime() < Date.now();
  }

  function isAllowedUrlProtocol(url) {
    return url.protocol === "https:" || url.protocol === "http:" || (location.protocol === "file:" && url.protocol === "file:");
  }

  function toSafeUrl(url, baseUrl = location.href) {
    const trimmed = String(url || "").trim();
    if (!trimmed) return "";
    try {
      const parsed = new URL(trimmed, baseUrl);
      return isAllowedUrlProtocol(parsed) ? parsed.href : "";
    } catch (_error) {
      return "";
    }
  }

  function safeUrl(url) {
    return toSafeUrl(url, location.href);
  }

  function isProductUrl(url) {
    try {
      return new URL(url, location.href).pathname.startsWith("/item/");
    } catch (_error) {
      return false;
    }
  }

  function getSourceResultUrl(orderId) {
    return `https://pay.ldxp.cn/order/result/${encodeURIComponent(orderId)}`;
  }

  function getSourceOrderUrl() {
    return sanitizeSourceOrderUrl(location.href);
  }

  function sanitizeSourceOrderUrl(value) {
    try {
      const url = new URL(value || location.href, location.href);
      if (!isAllowedUrlProtocol(url)) return "";
      if (url.hostname === "pay.ldxp.cn" && url.pathname.startsWith("/order")) {
        return `${url.origin}${url.pathname}`;
      }
      return url.href;
    } catch (_error) {
      return "";
    }
  }

  function extractOrderInfo(row) {
    const text = getElementText(row);
    const orderId = (text.match(ORDER_ID_RE) || [])[0];
    if (!orderId) return null;

    const orderDate = normalizeDateTime(text);
    const productName = inferProductName(row, text, orderId, orderDate);
    const productUrl = getProductUrlFromRow(row);

    return {
      orderId,
      orderDate,
      productName,
      productUrl,
      sourceOrderUrl: getSourceOrderUrl(),
      sourceResultUrl: getSourceResultUrl(orderId)
    };
  }

  function inferProductName(row, text, orderId, orderDate) {
    const directName = findProductNameElement(row);
    if (directName) {
      const value = normalizeWhitespace(
        directName.getAttribute("data-product-name") ||
          directName.getAttribute("data-title") ||
          getElementText(directName)
      );
      if (value && !ORDER_ID_RE.test(value)) return value;
    }

    const lines = String(text || "")
      .split(/\n| {2,}/)
      .map((line) => normalizeWhitespace(line))
      .filter(Boolean);

    const rejected = [/订单/, /编号/, /时间/, /日期/, /已付款/, /已关闭/, /未付款/, /过期/, /卡密/];
    const candidate = lines.find((line) => {
      if (line.includes(orderId)) return false;
      if (orderDate && line.includes(orderDate.slice(0, 10))) return false;
      if (DATE_RE.test(line)) return false;
      if (rejected.some((rule) => rule.test(line))) return false;
      return line.length >= 2 && line.length <= 80;
    });

    return candidate || "";
  }

  function findProductNameElement(row) {
    return row.querySelector(
      "[data-product-name], [data-title], .product-name, .goods-name, .goods-title, .item-title, .title, .name"
    );
  }

  function getProductUrlFromRow(row) {
    const firstCell = row.matches("tr") ? row.querySelector("td, th") : row;
    const directLink = firstCell?.querySelector("a[href]");
    if (directLink) return safeUrl(directLink.getAttribute("href"));

    const productName = findProductNameElement(row);
    const wrappedLink = productName?.closest("a[href]");
    return wrappedLink ? safeUrl(wrappedLink.getAttribute("href")) : "";
  }

  function collectOrderRows() {
    const tableRows = Array.from(document.querySelectorAll("tbody tr")).filter((row) => {
      const text = getElementText(row);
      return countOrderIds(text) === 1 && Boolean(extractOrderInfo(row));
    });
    if (tableRows.length) return tableRows;

    const selectors = ["li", "[class*='order']", "[class*='item']", "[class*='row']", "[class*='card']"];
    const possibleRows = Array.from(document.querySelectorAll(selectors.join(",")));
    const rows = new Set();

    possibleRows.forEach((element) => {
      if (element.closest(".ldxp-drawer") || element.closest(".ldxp-order-panel")) return;
      if (countOrderIds(getElementText(element)) !== 1) return;

      const row =
        element.closest("li") ||
        element.closest("[class*='order']") ||
        element.closest("[class*='item']") ||
        element;

      if (row && !row.closest(".ldxp-drawer")) rows.add(row);
    });

    return Array.from(rows).filter((row) => Boolean(extractOrderInfo(row)));
  }

  function countOrderIds(text) {
    return new Set(String(text || "").match(new RegExp(ORDER_ID_RE.source, "gi")) || []).size;
  }

  function getRecord(orderInfo) {
    const metadata = orderMetadata[orderInfo.orderId] || {};
    const record = {
      ...orderInfo,
      ...metadata,
      ...(orders[orderInfo.orderId] || {})
    };

    record.productUrl = safeUrl(record.productUrl);
    if (isProductUrl(record.shopUrl) && metadata.shopUrl) record.shopUrl = metadata.shopUrl;
    record.shopUrl = safeUrl(record.shopUrl);
    record.sourceOrderUrl = sanitizeSourceOrderUrl(record.sourceOrderUrl || orderInfo.sourceOrderUrl);
    record.merchantContact = sanitizeMerchantContact(record.merchantContact);
    return record;
  }

  function isRegistered(record) {
    return Boolean(
      record.shopName ||
        record.shopUrl ||
        record.productUrl ||
        record.expireAt ||
        record.cardSecretRaw ||
        record.merchantContact ||
        record.notes
    );
  }

  function getEnhancementHost(row) {
    if (row.matches("tr")) {
      row.querySelectorAll(":scope > .ldxp-enhancement-cell").forEach((cell) => cell.remove());
      const firstCell = row.querySelector("td, th");
      if (firstCell) {
        firstCell.classList.add("ldxp-enhancement-host");
        return firstCell;
      }
    }
    return row;
  }

  function renderOrderEnhancement(row, orderInfo) {
    const host = getEnhancementHost(row);
    let panel = host.querySelector(".ldxp-order-panel");
    if (!panel) {
      panel = document.createElement("div");
      panel.className = "ldxp-order-panel";
      panel.setAttribute(ENHANCED_ATTR, "true");
      host.appendChild(panel);
    }

    const record = getRecord(orderInfo);
    const savedRegistered = isRegistered(orders[orderInfo.orderId] || {});
    const validityDays =
      record.validityDays !== "" && record.validityDays !== undefined
        ? record.validityDays
        : calculateValidityDays(record.orderDate, record.expireAt);
    const shopUrl = safeUrl(record.shopUrl);
    const productUrl = safeUrl(record.productUrl);
    const expired = savedRegistered && isExpired(record);
    const statusClass = expired ? "is-expired" : savedRegistered ? "is-saved" : "is-empty";
    const statusLabel = expired ? "已过期" : savedRegistered ? "已登记" : "未登记";
    const validityText = validityDays === "" ? "未计算" : `${escapeHtml(validityDays)} 天`;

    bindProductLink(row, productUrl);

    panel.innerHTML = `
      <div class="ldxp-order-panel__top">
        <span class="ldxp-order-panel__status ${statusClass}">
          ${statusLabel}
        </span>
      </div>
      <div class="ldxp-order-panel__meta">
        <div class="ldxp-order-panel__line">
          <span class="ldxp-order-panel__label">店铺</span>
          ${renderShopName(record.shopName, shopUrl)}
        </div>
        <div class="ldxp-order-panel__line">
          <span class="ldxp-order-panel__label">有效期</span>
          <span class="ldxp-order-panel__value">${validityText}</span>
        </div>
      </div>
      <div class="ldxp-order-panel__actions">
        <button type="button" class="ldxp-button ldxp-button--primary" data-ldxp-edit>编辑</button>
      </div>
    `;

    panel.querySelector("[data-ldxp-edit]").addEventListener("click", () => openDrawer(record));
  }

  function renderShopName(shopName, shopUrl) {
    const safeShopUrl = safeUrl(shopUrl);
    const displayName = shopName || (safeShopUrl ? "未命名店铺" : "未匹配");
    const escapedName = escapeHtml(displayName);
    const title = escapeHtml(displayName);
    if (!safeShopUrl) {
      return `<span class="ldxp-order-panel__value" title="${title}">${escapedName}</span>`;
    }

    return `<a class="ldxp-order-panel__value ldxp-shop-link" href="${escapeHtml(
      safeShopUrl
    )}" target="_blank" rel="noopener" title="${title}">${escapedName}</a>`;
  }

  function bindProductLink(row, productUrl) {
    const url = safeUrl(productUrl);
    const element = findProductNameElement(row);
    if (!element) return;

    if (!url) {
      element.classList.remove("ldxp-goods-link");
      element.removeAttribute("role");
      element.removeAttribute("tabindex");
      element.removeAttribute("title");
      element.onclick = null;
      element.onkeydown = null;
      return;
    }

    element.classList.add("ldxp-goods-link");
    element.setAttribute("role", "link");
    element.setAttribute("tabindex", "0");
    element.setAttribute("title", "打开商品页");
    element.onclick = (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      window.open(url, "_blank", "noopener");
    };
    element.onkeydown = (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      window.open(url, "_blank", "noopener");
    };
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function ensureDrawer() {
    if (drawer) return drawer;

    drawer = document.createElement("aside");
    drawer.className = "ldxp-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-hidden", "true");
    drawer.setAttribute("aria-labelledby", "ldxp-drawer-title");
    drawer.innerHTML = `
      <div class="ldxp-drawer__header">
        <div>
          <h2 class="ldxp-drawer__title" id="ldxp-drawer-title">订单登记</h2>
          <p class="ldxp-drawer__subtitle">本地保存，不上传云端</p>
        </div>
        <button type="button" class="ldxp-button" data-ldxp-close>关闭</button>
      </div>
      <div class="ldxp-drawer__body">
        <form class="ldxp-form-grid" data-ldxp-form>
          ${fieldMarkup("orderId", "订单ID", "text", true)}
          ${fieldMarkup("orderDate", "订单日期", "text", false)}
          ${fieldMarkup("productName", "商品名", "text", false, "ldxp-field--full")}
          ${fieldMarkup("productUrl", "商品链接", "url", false, "ldxp-field--full")}
          ${fieldMarkup("shopName", "店铺名称", "text", false)}
          ${fieldMarkup("shopUrl", "店铺链接", "url", false)}
          ${fieldMarkup("expireAt", "过期时间", "date", false)}
          ${fieldMarkup("validityDays", "有效天数", "text", true)}
          ${fieldMarkup("sourceOrderUrl", "订单页链接", "url", false, "ldxp-field--full")}
          ${fieldMarkup("sourceResultUrl", "卡密结果页链接", "url", false, "ldxp-field--full")}
          ${textareaMarkup("cardSecretRaw", "卡密原文")}
          ${fieldMarkup("merchantContact", "商家联系方式", "text", false, "ldxp-field--full")}
          ${textareaMarkup("notes", "备注")}
        </form>
        <div class="ldxp-drawer__status" data-ldxp-status></div>
        <div class="ldxp-drawer__secondary-actions">
          <button type="button" class="ldxp-button" data-ldxp-fetch-card>获取卡密并填充</button>
          <button type="button" class="ldxp-button" data-ldxp-open-product-action>打开商品</button>
          <button type="button" class="ldxp-button" data-ldxp-open-shop-action>打开店铺</button>
          <button type="button" class="ldxp-button ldxp-button--danger" data-ldxp-delete>删除本地登记</button>
        </div>
        <div class="ldxp-drawer__actions">
          <button type="button" class="ldxp-button ldxp-button--primary" data-ldxp-save>保存</button>
          <button type="button" class="ldxp-button" data-ldxp-cancel>取消</button>
        </div>
      </div>
    `;

    document.body.appendChild(drawer);
    drawer.querySelector("[data-ldxp-close]").addEventListener("click", closeDrawer);
    drawer.querySelector("[data-ldxp-cancel]").addEventListener("click", closeDrawer);
    drawer.querySelector("[data-ldxp-save]").addEventListener("click", saveActiveOrder);
    drawer.querySelector("[data-ldxp-delete]").addEventListener("click", deleteActiveOrder);
    drawer.querySelector("[data-ldxp-fetch-card]").addEventListener("click", fetchCardForActiveOrder);
    drawer.querySelector("[data-ldxp-open-product-action]").addEventListener("click", () => {
      const url = safeUrl(getFieldValue("productUrl"));
      if (url) window.open(url, "_blank", "noopener");
      else setDrawerStatus("商品链接为空，无法打开。", "error");
    });
    drawer.querySelector("[data-ldxp-open-shop-action]").addEventListener("click", () => {
      const url = safeUrl(getFieldValue("shopUrl"));
      if (url) window.open(url, "_blank", "noopener");
      else setDrawerStatus("店铺链接为空，无法打开。", "error");
    });
    ["orderDate", "expireAt"].forEach((name) => {
      drawer.querySelector(`[name="${name}"]`).addEventListener("input", updateValidityField);
    });

    return drawer;
  }

  function fieldMarkup(name, label, type, readonly, extraClass = "") {
    return `
      <div class="ldxp-field ${extraClass}">
        <label for="ldxp-${name}">${label}</label>
        <input id="ldxp-${name}" name="${name}" type="${type}" ${readonly ? "readonly" : ""}>
      </div>
    `;
  }

  function textareaMarkup(name, label) {
    return `
      <div class="ldxp-field ldxp-field--full">
        <label for="ldxp-${name}">${label}</label>
        <textarea id="ldxp-${name}" name="${name}"></textarea>
      </div>
    `;
  }

  function openDrawer(record) {
    activeOrder = { ...record };
    ensureDrawer();
    setFormValues(activeOrder);
    updateValidityField();
    setDrawerStatus("");
    drawer.classList.add("is-open");
    drawer.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    if (drawer) {
      drawer.classList.remove("is-open");
      drawer.setAttribute("aria-hidden", "true");
    }
    activeOrder = null;
  }

  function getForm() {
    return ensureDrawer().querySelector("[data-ldxp-form]");
  }

  function getFieldValue(name) {
    const field = getForm().elements[name];
    return field ? field.value.trim() : "";
  }

  function setFieldValue(name, value) {
    const field = getForm().elements[name];
    if (field) field.value = value || "";
  }

  function setFormValues(record) {
    [
      "orderId",
      "orderDate",
      "productName",
      "productUrl",
      "shopName",
      "shopUrl",
      "expireAt",
      "validityDays",
      "cardSecretRaw",
      "merchantContact",
      "notes",
      "sourceOrderUrl",
      "sourceResultUrl"
    ].forEach((name) => setFieldValue(name, record[name] || ""));
  }

  function readFormRecord() {
    const orderDate = getFieldValue("orderDate");
    const expireAt = getFieldValue("expireAt");
    const validityDays = calculateValidityDays(orderDate, expireAt);

    return {
      orderId: getFieldValue("orderId"),
      orderDate,
      productName: getFieldValue("productName"),
      productUrl: safeUrl(getFieldValue("productUrl")),
      shopName: getFieldValue("shopName"),
      shopUrl: safeUrl(getFieldValue("shopUrl")),
      expireAt,
      validityDays,
      cardSecretRaw: getFieldValue("cardSecretRaw"),
      merchantContact: sanitizeMerchantContact(getFieldValue("merchantContact")),
      notes: getFieldValue("notes"),
      sourceOrderUrl: sanitizeSourceOrderUrl(getFieldValue("sourceOrderUrl") || getSourceOrderUrl()),
      sourceResultUrl: safeUrl(getFieldValue("sourceResultUrl")) || getSourceResultUrl(getFieldValue("orderId"))
    };
  }

  function updateValidityField() {
    const days = calculateValidityDays(getFieldValue("orderDate"), getFieldValue("expireAt"));
    setFieldValue("validityDays", days === "" ? "" : String(days));
    if (days !== "" && days < 0) {
      setDrawerStatus("过期时间早于订单日期，请确认。", "error");
    } else {
      setDrawerStatus("");
    }
  }

  function setDrawerStatus(message, type = "") {
    const status = ensureDrawer().querySelector("[data-ldxp-status]");
    status.textContent = message || "";
    status.className = `ldxp-drawer__status ${type ? `is-${type}` : ""}`;
  }

  async function saveActiveOrder() {
    const record = readFormRecord();
    if (!record.orderId) {
      setDrawerStatus("保存失败：缺少订单ID。", "error");
      return;
    }
    if (record.expireAt && calculateValidityDays(record.orderDate, record.expireAt) < 0) {
      setDrawerStatus("过期时间早于订单日期，请修正后再保存。", "error");
      return;
    }

    try {
      const saved = await window.LdxpStorage.saveOrder(record);
      orders = await window.LdxpStorage.getOrders();
      activeOrder = saved;
      setDrawerStatus("已保存。", "success");
      enhancePage();
    } catch (error) {
      setDrawerStatus(error.message || "保存失败。", "error");
    }
  }

  async function deleteActiveOrder() {
    const orderId = getFieldValue("orderId");
    if (!orderId) return;
    if (!window.confirm(`删除订单 ${orderId} 的本地登记？`)) return;

    await window.LdxpStorage.deleteOrder(orderId);
    orders = await window.LdxpStorage.getOrders();
    setDrawerStatus("已删除本地登记。", "success");
    enhancePage();
  }

  async function fetchCardForActiveOrder() {
    const orderId = getFieldValue("orderId");
    const resultUrl = safeUrl(getFieldValue("sourceResultUrl")) || getSourceResultUrl(orderId);
    if (!orderId || !resultUrl) {
      setDrawerStatus("缺少订单ID，无法获取卡密。", "error");
      return;
    }

    setDrawerStatus("正在获取订单详情...");
    try {
      let parsed = await fetchOrderInfo(orderId, resultUrl);

      if (!hasParsedResult(parsed)) {
        const response = await fetch(resultUrl, { credentials: "include" });
        if (!response.ok) {
          throw new Error(`请求失败：HTTP ${response.status}`);
        }
        const html = await response.text();
        parsed = {
          ...parsed,
          ...parseResultPage(html, resultUrl)
        };
      }
      parsed = mergeParsedInfo(parsed, await fetchProductInfo(parsed.productUrl || getFieldValue("productUrl"), orderId));
      if (!parsed.cardSecretRaw) {
        parsed.cardSecretRaw = await fetchExportedCardSecret(orderId, parsed.exportCardsUrl);
      }
      parsed.merchantContact = sanitizeMerchantContact(parsed.merchantContact);

      if (parsed.cardSecretRaw && !getFieldValue("cardSecretRaw")) setFieldValue("cardSecretRaw", parsed.cardSecretRaw);
      if (parsed.merchantContact && !getFieldValue("merchantContact")) setFieldValue("merchantContact", parsed.merchantContact);
      if (parsed.productName && !getFieldValue("productName")) setFieldValue("productName", parsed.productName);
      if (parsed.productUrl && !getFieldValue("productUrl")) setFieldValue("productUrl", parsed.productUrl);
      if (parsed.shopUrl && !getFieldValue("shopUrl")) setFieldValue("shopUrl", parsed.shopUrl);
      if (parsed.shopName && !getFieldValue("shopName")) setFieldValue("shopName", parsed.shopName);

      const filled = [parsed.cardSecretRaw, parsed.merchantContact, parsed.productName, parsed.productUrl, parsed.shopUrl, parsed.shopName].filter(Boolean).length;
      setDrawerStatus(filled ? "已从结果页填充可识别信息。" : "结果页已获取，但没有解析到明确的卡密字段。", filled ? "success" : "");
    } catch (error) {
      setDrawerStatus(error.message || "卡密结果页请求失败。", "error");
    }
  }

  function hasParsedResult(parsed) {
    return Boolean(
      parsed &&
        (parsed.cardSecretRaw || parsed.merchantContact || parsed.productName || parsed.productUrl || parsed.shopUrl || parsed.shopName)
    );
  }

  function mergeParsedInfo(primary, fallback) {
    if (!fallback) return primary || {};
    const merged = { ...(primary || {}) };
    Object.entries(fallback).forEach(([key, value]) => {
      if (merged[key] === undefined || merged[key] === null || merged[key] === "") merged[key] = value;
    });
    return merged;
  }

  async function fetchOrderInfo(orderId, resultUrl) {
    const response = await fetch("https://pay.ldxp.cn/shopApi/Order/info", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trade_no: orderId, dump: 1 })
    });
    if (!response.ok) return {};

    const payload = await response.json();
    const data = payload && payload.data ? payload.data : {};
    const user = data.user || {};
    const responseData = data.response || {};
    const cards = Array.isArray(responseData.cards) ? responseData.cards : [];

    return {
      cardSecretRaw: cards.map((card) => normalizeWhitespace(card)).filter(Boolean).join("\n"),
      merchantContact: buildMerchantContact(data, user),
      productName: data.goods_name || data.parentGoods?.name || "",
      productUrl: absoluteUrl(data.goods?.link || data.parentGoods?.link || "", resultUrl),
      shopName: user.nickname || "",
      shopUrl: absoluteUrl(user.link || "", resultUrl),
      exportCardsUrl: absoluteUrl(responseData.export_cards_url || "", resultUrl)
    };
  }

  async function fetchProductInfo(productUrl, orderId) {
    const safeProductUrl = safeUrl(productUrl);
    const goodsKey = getGoodsKeyFromUrl(safeProductUrl);
    if (!goodsKey) return {};

    const requestInfo = async (tradeNo) => {
      const response = await fetch("https://pay.ldxp.cn/shopApi/Shop/goodsInfo", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goods_key: goodsKey, trade_no: tradeNo || "" })
      });
      if (!response.ok) return {};

      const payload = await response.json();
      const data = payload && payload.data ? payload.data : {};
      if (!data || !Object.keys(data).length) return {};

      const user = data.user || {};
      return {
        merchantContact: buildMerchantContact(data, user),
        productName: data.name || "",
        productUrl: absoluteUrl(data.link || safeProductUrl, safeProductUrl),
        shopName: user.nickname || "",
        shopUrl: absoluteUrl(user.link || "", safeProductUrl)
      };
    };

    const withTradeNo = await requestInfo(orderId);
    if (hasParsedResult(withTradeNo) || !orderId) return withTradeNo;
    return requestInfo("");
  }

  function getGoodsKeyFromUrl(productUrl) {
    try {
      const url = new URL(productUrl, location.href);
      const match = url.pathname.match(/\/item\/([^/?#]+)/);
      return match ? match[1] : "";
    } catch (_error) {
      return "";
    }
  }

  async function fetchProductSnapshot(productUrl) {
    const safeProductUrl = safeUrl(productUrl);
    const goodsKey = getGoodsKeyFromUrl(safeProductUrl);
    if (!goodsKey) return {};

    const response = await fetch("https://pay.ldxp.cn/shopApi/Shop/goodsInfo", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goods_key: goodsKey, trade_no: "" })
    });
    if (!response.ok) return {};

    const payload = await response.json();
    const data = payload && payload.data ? payload.data : {};
    if (!data || !Object.keys(data).length) return {};

    const user = data.user || {};
    const categoryName = normalizeWhitespace(data.category?.name || data.category_name || "");
    const productName = normalizeWhitespace(data.name);
    return {
      name: productName,
      productName,
      url: absoluteUrl(data.link || safeProductUrl, safeProductUrl),
      itemUrl: absoluteUrl(data.link || safeProductUrl, safeProductUrl),
      shopName: normalizeWhitespace(user.nickname),
      shopUrl: absoluteUrl(user.link || "", safeProductUrl),
      merchantContact: sanitizeMerchantContact(buildMerchantContact(data, user)),
      category: categoryName,
      group: inferProductGroup(productName, categoryName),
      price: normalizeNumber(data.real_price ?? data.price),
      status: data.status === 1 ? "listed" : "unavailable",
      availabilityLabel: data.status === 1 ? "已上架，库存需打开确认" : "不可购买",
      sourceUpdatedAt: formatUnixTime(data.create_time) || ""
    };
  }

  function normalizeNumber(value) {
    if (value === null || value === undefined || value === "") return "";
    const number = Number(value);
    return Number.isFinite(number) ? number : "";
  }

  function inferProductGroup(name, category) {
    const text = `${name || ""} ${category || ""}`.toLowerCase();
    if (/(gpt|gbd|chatgpt|openai|codex|\bplus\b|\bteam\b)/i.test(text)) return "GPT/Codex";
    if (/gemini|google ai/i.test(text)) return "Gemini";
    if (/claude|anthropic/i.test(text)) return "Claude 中转";
    return "其它";
  }

  function buildMerchantContact(data, user) {
    const privateContacts = getPrivateContactValues(data);
    const values = [
      ["微信", user.contact_wechat],
      ["QQ", user.contact_qq],
      ["手机号", user.contact_mobile]
    ];

    const seen = new Set();
    return values
      .map(([label, value]) => [label, normalizeWhitespace(value)])
      .filter(([, value]) => value && !isPrivateContact(value, privateContacts) && !seen.has(value) && seen.add(value))
      .map(([label, value]) => `${label}：${value}`)
      .join("\n");
  }

  function getPrivateContactValues(data) {
    const values = getPagePrivateContactValues();
    const add = (value) => {
      String(value || "")
        .match(/\b1\d{10}\b/g)
        ?.forEach((phone) => values.add(phone));
    };

    add(data.contact);
    Object.values(data.buyer_value || {}).forEach(add);

    return values;
  }

  function getPagePrivateContactValues() {
    const values = new Set();
    const add = (value) => {
      String(value || "")
        .match(/\b1\d{10}\b/g)
        ?.forEach((phone) => values.add(phone));
    };

    try {
      add(queryAssist.keywords);
      add(queryAssist.ticket);
      const keyword = new URL(location.href).searchParams.get("keywords");
      const ticket = new URL(location.href).searchParams.get("ticket");
      add(keyword);
      add(ticket);
    } catch (_error) {
      // No-op: privacy filtering is best-effort when the page URL is not parseable.
    }

    return values;
  }

  function isPrivateContact(value, privateContacts) {
    const phones = String(value || "").match(/\b1\d{10}\b/g) || [];
    return phones.some((phone) => privateContacts.has(phone));
  }

  function sanitizeMerchantContact(value, privateContacts = getPagePrivateContactValues()) {
    return String(value || "")
      .split(/\r?\n/)
      .map((line) => normalizeWhitespace(line))
      .filter((line) => line && !isPrivateContact(line, privateContacts))
      .join("\n");
  }

  function sanitizeStoredOrdersForPrivacy(storedOrders) {
    const nextOrders = {};
    let changed = false;

    Object.entries(storedOrders || {}).forEach(([orderId, record]) => {
      const nextRecord = { ...record };
      const sanitizedContact = sanitizeMerchantContact(nextRecord.merchantContact);
      const sanitizedSourceOrderUrl = nextRecord.sourceOrderUrl ? sanitizeSourceOrderUrl(nextRecord.sourceOrderUrl) : "";

      if (nextRecord.merchantContact !== sanitizedContact) {
        nextRecord.merchantContact = sanitizedContact;
        changed = true;
      }
      if (nextRecord.sourceOrderUrl !== sanitizedSourceOrderUrl) {
        nextRecord.sourceOrderUrl = sanitizedSourceOrderUrl;
        changed = true;
      }

      nextOrders[orderId] = nextRecord;
    });

    return { changed, orders: nextOrders };
  }

  function absoluteUrl(url, baseUrl) {
    return toSafeUrl(url, baseUrl || location.href);
  }

  async function fetchExportedCardSecret(orderId, exportedUrl) {
    const exportUrl =
      exportedUrl || `https://pay.ldxp.cn/shopApi/Order/exportCards?trade_no=${encodeURIComponent(orderId)}`;
    const response = await fetch(exportUrl, { credentials: "include" });
    if (!response.ok) return "";

    const text = await response.text();
    return normalizeExportedCardText(text);
  }

  function normalizeExportedCardText(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map((line) => normalizeWhitespace(line))
      .filter((line) => line && !/^第?\d+张?$/.test(line) && !/^卡密导出$/.test(line))
      .join("\n");
  }

  function parseResultPage(html, resultUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const bodyText = String(doc.body ? doc.body.innerText || doc.body.textContent : "");
    const lines = bodyText
      .split(/\n/)
      .map((line) => normalizeWhitespace(line))
      .filter(Boolean);

    const cardLines = lines.filter((line) => /(卡密|卡号|密码|兑换码|提取码|账号|序列号)/.test(line));
    const contactLines = lines.filter((line) => /(商家|客服|联系|微信|QQ|电话|手机号)/i.test(line));
    const productLine = lines.find((line) => /(商品|产品|名称)/.test(line) && line.length <= 120);

    const shopLink = Array.from(doc.querySelectorAll("a[href]")).find((anchor) => {
      const href = anchor.getAttribute("href") || "";
      const text = normalizeWhitespace(anchor.textContent);
      return href.includes("/shop") || /店铺|商铺|商家/.test(text);
    });

    const absoluteShopUrl = shopLink ? absoluteUrl(shopLink.getAttribute("href"), resultUrl) : "";
    const shopName = shopLink ? normalizeWhitespace(shopLink.textContent) : "";
    const productLink = Array.from(doc.querySelectorAll("a[href]")).find((anchor) => {
      const href = anchor.getAttribute("href") || "";
      return href.includes("/item/");
    });

    return {
      cardSecretRaw: cardLines.join("\n"),
      merchantContact: contactLines.join("\n"),
      productName: productLine ? productLine.replace(/^商品[^：:]*[：:]\s*/, "") : "",
      productUrl: productLink ? absoluteUrl(productLink.getAttribute("href"), resultUrl) : "",
      shopUrl: absoluteShopUrl,
      shopName
    };
  }

  function getOrderListPayload() {
    const params = new URL(location.href).searchParams;
    const numberParam = (name, fallback) => {
      const raw = params.get(name);
      if (raw === null || raw === "") return fallback;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 ? value : fallback;
    };

    const payload = {
      status: numberParam("status", 999),
      current: numberParam("current", numberParam("page", 1)),
      pageSize: numberParam("pageSize", 10),
      total: 0
    };
    ["keywords", "ticket"].forEach((name) => {
      const value = params.get(name);
      if (value) payload[name] = value;
    });

    return payload;
  }

  function shouldFetchOrderListMetadata() {
    if (location.hostname !== "pay.ldxp.cn" || location.pathname !== "/order") return false;
    const params = new URL(location.href).searchParams;
    return Boolean(params.get("keywords") && params.get("ticket"));
  }

  async function refreshOrderMetadata(force = false) {
    if (!shouldFetchOrderListMetadata()) {
      orderMetadata = {};
      orderMetadataKey = "";
      orderMetadataPromise = null;
      return;
    }

    const payload = getOrderListPayload();
    const key = JSON.stringify(payload);
    if (!force && orderMetadataKey === key && orderMetadataPromise) return orderMetadataPromise;

    orderMetadataKey = key;
    orderMetadataPromise = fetchOrderListMetadata(payload)
      .then((metadata) => {
        orderMetadata = metadata;
        enhancePage();
        return metadata;
      })
      .catch(() => {
        orderMetadata = {};
        return {};
      });
    return orderMetadataPromise;
  }

  async function fetchOrderListMetadata(payload) {
    const response = await fetch("https://pay.ldxp.cn/shopApi/Order/list", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) return {};

    const result = await response.json();
    const list = Array.isArray(result?.data?.list) ? result.data.list : [];
    return list.reduce((metadata, item) => {
      const orderId = normalizeWhitespace(item?.trade_no);
      if (!orderId) return metadata;

      const user = item.user || {};
      metadata[orderId] = {
        orderId,
        orderDate: formatUnixTime(item.create_time),
        productName: normalizeWhitespace(item.goods_name),
        productUrl: absoluteUrl(item.goods?.link || item.parentGoods?.link || "", location.href),
        shopName: normalizeWhitespace(user.nickname),
        shopUrl: absoluteUrl(user.link || "", location.href),
        merchantContact: buildMerchantContact(item, user),
        sourceOrderUrl: getSourceOrderUrl(),
        sourceResultUrl: getSourceResultUrl(orderId)
      };
      return metadata;
    }, {});
  }

  function formatUnixTime(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
    const date = new Date(timestamp * 1000);
    const pad = (part) => String(part).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
      date.getMinutes()
    )}:${pad(date.getSeconds())}`;
  }

  function normalizeQueryAssistValue(value) {
    const trimmed = normalizeWhitespace(value);
    if (!trimmed || /[\r\n]/.test(trimmed) || /[<>]/.test(trimmed) || trimmed.length > 128) return "";
    return trimmed;
  }

  function normalizeQueryAssistSettings(settings) {
    return {
      keywords: normalizeQueryAssistValue(settings && settings.keywords),
      ticket: normalizeQueryAssistValue(settings && settings.ticket)
    };
  }

  function getLabelledByText(input) {
    return String(input.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .map((id) => normalizeWhitespace(document.getElementById(id)?.textContent))
      .filter(Boolean)
      .join(" ");
  }

  function getQueryAssistDescriptor(input) {
    return [
      input.getAttribute("placeholder"),
      input.getAttribute("aria-label"),
      input.getAttribute("autocomplete"),
      input.getAttribute("name"),
      input.id,
      getLabelledByText(input),
      input.closest("label")?.textContent
    ]
      .map((part) => normalizeWhitespace(part))
      .filter(Boolean)
      .join(" ");
  }

  function getQueryAssistFieldKind(input) {
    if (!input || input.closest(".ldxp-drawer, .ldxp-order-panel, .ldxp-watch-panel")) return "";

    const type = String(input.getAttribute("type") || "").toLowerCase();
    if (["button", "submit", "reset", "file", "image", "checkbox", "radio", "hidden"].includes(type)) return "";

    const descriptor = getQueryAssistDescriptor(input);
    if (!descriptor) return "";
    if (/(验证码|校验码|captcha|otp|one-time|动态码|短信码|图形码)/i.test(descriptor) && !/(查询密码|安全密码|查看卡密|密码)/.test(descriptor)) {
      return "";
    }

    if (/(^|\b)(ticket|password|passwd|pwd)(\b|$)|安全密码|查询密码|访问密码|查看卡密|取卡密码/.test(descriptor)) {
      return "ticket";
    }

    if (
      /(^|\b)(keywords?|keyword|query|search|mobile|phone)(\b|$)|订单查询|查询内容|查询账号|订单号|订单编号|订单ID|订单编码|编码|编号|手机号|手机号码|联系电话|手机|号码|账号/.test(
        descriptor
      )
    ) {
      return "keywords";
    }

    return "";
  }

  function isLikelyQueryAssistValue(kind, value) {
    if (!kind || !value || value.length < 4 || value.length > 128) return false;
    if (kind === "keywords" && /^[0-9A-Za-z_-]{4,}$/.test(value)) return true;
    if (kind === "keywords" && /^1[3-9]\d{9}$/.test(value)) return true;
    return kind === "ticket";
  }

  function collectQueryAssistInputs(root = document) {
    const scope = root.querySelectorAll ? root : document;
    const inputs = root.matches?.(QUERY_ASSIST_INPUT_SELECTOR) ? [root] : [];
    inputs.push(...Array.from(scope.querySelectorAll(QUERY_ASSIST_INPUT_SELECTOR)));
    return Array.from(new Set(inputs));
  }

  async function loadQueryAssist() {
    if (!queryAssistPromise) {
      queryAssistPromise = window.LdxpStorage.getQueryAssist()
        .then((settings) => {
          queryAssist = normalizeQueryAssistSettings(settings);
          return queryAssist;
        })
        .catch(() => {
          queryAssist = {};
          return queryAssist;
        });
    }
    return queryAssistPromise;
  }

  function queueQueryAssistSave(values) {
    const nextValues = {};

    Object.entries(values || {}).forEach(([kind, rawValue]) => {
      const value = normalizeQueryAssistValue(rawValue);
      if (!isLikelyQueryAssistValue(kind, value)) return;
      if (queryAssist[kind] === value || pendingQueryAssistValues[kind] === value) return;
      nextValues[kind] = value;
    });

    if (!Object.keys(nextValues).length) return;
    pendingQueryAssistValues = { ...pendingQueryAssistValues, ...nextValues };
    clearTimeout(queryAssistSaveTimer);
    queryAssistSaveTimer = setTimeout(savePendingQueryAssistValues, 300);
  }

  async function savePendingQueryAssistValues() {
    const values = pendingQueryAssistValues;
    pendingQueryAssistValues = {};
    if (!Object.keys(values).length) return;

    try {
      const saved = await window.LdxpStorage.saveQueryAssist(values);
      queryAssist = normalizeQueryAssistSettings(saved);
      queryAssistPromise = Promise.resolve(queryAssist);
      fillRememberedQueryInputs();
    } catch (_error) {
      // Remembering the query inputs is a convenience feature; failure should not block the page.
    }
  }

  function rememberQueryAssistFromInput(input) {
    const kind = getQueryAssistFieldKind(input);
    const value = normalizeQueryAssistValue(input && input.value);
    if (!isLikelyQueryAssistValue(kind, value)) return;
    queueQueryAssistSave({ [kind]: value });
  }

  function rememberQueryAssistFromUrl() {
    try {
      const params = new URL(location.href).searchParams;
      queueQueryAssistSave({
        keywords: params.get("keywords") || "",
        ticket: params.get("ticket") || ""
      });
    } catch (_error) {
      // No-op: URL parsing is best-effort for the local fixture and unusual browser states.
    }
  }

  function attachQueryAssistListeners(root = document) {
    collectQueryAssistInputs(root).forEach((input) => {
      if (!getQueryAssistFieldKind(input) || input.dataset.ldxpQueryAssistAttached) return;
      input.dataset.ldxpQueryAssistAttached = "true";
      ["input", "change", "blur"].forEach((eventName) => {
        input.addEventListener(eventName, () => rememberQueryAssistFromInput(input));
      });
      rememberQueryAssistFromInput(input);
    });
  }

  async function fillRememberedQueryInputs(root = document) {
    if (!isOrderPageLike()) return;
    await loadQueryAssist();

    collectQueryAssistInputs(root).forEach((input) => {
      const kind = getQueryAssistFieldKind(input);
      const value = queryAssist[kind];
      if (!value || !isLikelyQueryAssistValue(kind, value)) return;
      if (input.value) return;
      if (input.disabled || input.readOnly) return;
      setNativeInputValue(input, value);
    });
  }

  async function syncQueryAssist(root = document) {
    if (!isOrderPageLike()) return;
    await loadQueryAssist();
    rememberQueryAssistFromUrl();
    attachQueryAssistListeners(root);
    fillRememberedQueryInputs(root);
  }

  function startQueryAssistAutoFill() {
    if (queryAssistFillTimer) return;
    queryAssistFillTimer = window.setInterval(() => syncQueryAssist(), 500);
  }

  function setNativeInputValue(input, value) {
    const valueSetter = Object.getOwnPropertyDescriptor(input, "value")?.set;
    const prototype = input instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const prototypeSetter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    const setter = valueSetter || prototypeSetter;
    if (setter) setter.call(input, value);
    else input.value = value;

    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function getWatchPageType() {
    if (document.body?.dataset.ldxpWatchFixture) return document.body.dataset.ldxpWatchFixture;
    if (location.pathname.startsWith("/item/")) return "product";
    if (location.pathname.startsWith("/shop/")) return "shop";
    return "link";
  }

  function getWatchPageTitle() {
    const selectors = [
      "[data-product-name]",
      "[data-title]",
      ".goods-name",
      ".goods-title",
      ".product-name",
      ".product-title",
      ".shop-name",
      ".shop-title",
      "h1",
      "h2"
    ];
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const text = normalizeWhitespace(element?.getAttribute("data-product-name") || element?.getAttribute("data-title") || getElementText(element));
      if (text) return text;
    }

    const title = normalizeWhitespace(document.title).replace(/[-|_]?链动小铺.*$/i, "").trim();
    if (title) return title;

    const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() || "");
    return slug ? `${getWatchPageType() === "shop" ? "店铺" : "商品"} ${slug}` : "当前链接";
  }

  function getCurrentWatchBaseRecord() {
    const type = getWatchPageType();
    const url = safeUrl(location.href);
    const name = getWatchPageTitle();
    const record = {
      type,
      source: "manual",
      sourceName: "手动加入",
      name,
      url,
      lastCheckedAt: new Date().toISOString()
    };

    if (type === "shop") {
      record.shopName = name;
      record.shopUrl = url;
      record.status = "unknown";
      record.availabilityLabel = "店铺已收集，商品库存以刷新结果为准";
      record.products = [];
    } else if (type === "product") {
      record.productName = name;
      record.itemUrl = url;
      record.status = "unknown";
      record.availabilityLabel = "已收集，库存需打开确认";
    }

    record.id = window.LdxpStorage.getWatchItemId(record);
    return record;
  }

  async function buildCurrentWatchRecord() {
    const base = getCurrentWatchBaseRecord();
    if (base.type !== "product") return base;

    const snapshot = await fetchProductSnapshot(base.url);
    const record = {
      ...base,
      ...snapshot,
      type: "product",
      source: "manual",
      sourceName: "手动加入",
      lastCheckedAt: new Date().toISOString()
    };
    record.url = safeUrl(record.itemUrl || record.url);
    record.id = window.LdxpStorage.getWatchItemId(record);
    return record;
  }

  function renderWatchPanel() {
    if (!isWatchablePageLike()) {
      removeWatchPanel();
      return;
    }

    if (!watchPanel) {
      watchPanel = document.createElement("aside");
      watchPanel.className = "ldxp-watch-panel";
      watchPanel.setAttribute("aria-label", "LDXP 收集");
      document.body.appendChild(watchPanel);
    }

    const base = getCurrentWatchBaseRecord();
    const typeLabel = base.type === "shop" ? "店铺" : "商品";
    watchPanel.innerHTML = `
      <div class="ldxp-watch-panel__title">LDXP 收集</div>
      <div class="ldxp-watch-panel__body">
        <span class="ldxp-watch-panel__type">${typeLabel}</span>
        <strong title="${escapeHtml(base.name)}">${escapeHtml(base.name)}</strong>
      </div>
      <div class="ldxp-watch-panel__actions">
        <button type="button" class="ldxp-button ldxp-button--primary" data-ldxp-save-watch>加入收集</button>
      </div>
      <p class="ldxp-watch-panel__status" data-ldxp-watch-status>未加入本地收集。</p>
    `;

    watchPanel.querySelector("[data-ldxp-save-watch]").addEventListener("click", saveCurrentWatchRecord);
    updateWatchPanelSavedState(base.id);
  }

  async function updateWatchPanelSavedState(id) {
    if (!watchPanel || !id) return;
    try {
      const items = await window.LdxpStorage.getWatchItems();
      const saved = Boolean(items[id]);
      const button = watchPanel.querySelector("[data-ldxp-save-watch]");
      const status = watchPanel.querySelector("[data-ldxp-watch-status]");
      if (button) button.textContent = saved ? "更新收集" : "加入收集";
      if (status && saved) status.textContent = "已在本地收集清单中。";
    } catch (_error) {
      // Storage failures are surfaced when the user explicitly saves.
    }
  }

  async function saveCurrentWatchRecord() {
    const status = watchPanel?.querySelector("[data-ldxp-watch-status]");
    const button = watchPanel?.querySelector("[data-ldxp-save-watch]");
    if (status) status.textContent = "正在识别当前链接...";
    if (button) button.disabled = true;

    try {
      const record = await buildCurrentWatchRecord();
      await window.LdxpStorage.saveWatchItem(record);
      if (status) {
        status.textContent =
          record.type === "product"
            ? "已加入本地收集。价格已记录，库存以刷新快照或原链接为准。"
            : "已加入本地收集。";
      }
      if (button) button.textContent = "更新收集";
    } catch (error) {
      if (status) status.textContent = error.message || "加入收集失败。";
    } finally {
      if (button) button.disabled = false;
    }
  }

  function removeWatchPanel() {
    if (!watchPanel) return;
    watchPanel.remove();
    watchPanel = null;
  }

  function enhancePage() {
    if (isOrderPageLike()) {
      collectOrderRows().forEach((row) => {
        const info = extractOrderInfo(row);
        if (!info) return;
        row.setAttribute(ENHANCED_ATTR, "true");
        renderOrderEnhancement(row, info);
      });
    } else {
      removeOrderEnhancements();
    }

    renderWatchPanel();
  }

  function removeOrderEnhancements() {
    document.querySelectorAll(".ldxp-order-panel").forEach((panel) => {
      const cell = panel.closest(".ldxp-enhancement-cell");
      if (cell && cell.children.length === 1) {
        cell.remove();
      } else {
        panel.remove();
      }
    });

    if (drawer) {
      drawer.remove();
      drawer = null;
      activeOrder = null;
    }
  }

  function removeEnhancements() {
    removeOrderEnhancements();
    removeWatchPanel();
  }

  function scheduleEnhance() {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(enhancePage, 120);
  }

  async function start() {
    if (!window.LdxpStorage || !isSupportedPageLike()) return;
    if (isOrderPageLike()) {
      orders = await window.LdxpStorage.getOrders();
      const sanitized = sanitizeStoredOrdersForPrivacy(orders);
      if (sanitized.changed) {
        orders = sanitized.orders;
        await window.LdxpStorage.setOrders(orders);
      }
      await syncQueryAssist();
      startQueryAssistAutoFill();
    }
    enhancePage();
    refreshOrderMetadata();
    observer = new MutationObserver((mutations) => {
      let shouldEnhance = false;
      mutations.forEach((mutation) => {
        Array.from(mutation.addedNodes).forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          if (
            !node.closest?.(".ldxp-drawer") &&
            !node.closest?.(".ldxp-order-panel") &&
            !node.closest?.(".ldxp-watch-panel")
          ) {
            shouldEnhance = true;
          }
          if (isOrderPageLike()) syncQueryAssist(node);
        });
      });
      if (shouldEnhance) scheduleEnhance();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    routeTimer = window.setInterval(async () => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      orderMetadata = {};
      orderMetadataKey = "";
      orderMetadataPromise = null;
      if (isOrderPageLike()) {
        orders = await window.LdxpStorage.getOrders();
        syncQueryAssist();
      }
      scheduleEnhance();
      refreshOrderMetadata(true);
    }, 500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
