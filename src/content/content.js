(function initLdxpOrderRegistrar() {
  "use strict";

  if (window.__ldxpOrderRegistrarLoaded) return;
  window.__ldxpOrderRegistrarLoaded = true;

  const ORDER_ID_RE = /\bLD\d{6}[A-Z0-9]{5,}\b/i;
  const DATE_RE = /(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})(?:日)?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/;
  const ENHANCED_ATTR = "data-ldxp-enhanced";
  const DEFAULT_QUERY_PASSWORD = "";

  let orders = {};
  let orderMetadata = {};
  let orderMetadataKey = "";
  let orderMetadataPromise = null;
  let activeOrder = null;
  let drawer = null;
  let observer = null;
  let enhanceTimer = null;
  let passwordFillTimer = null;
  let routeTimer = null;
  let lastUrl = location.href;

  function isOrderPageLike() {
    if (location.hostname === "pay.ldxp.cn") {
      return location.pathname === "/order" || location.pathname === "/order/";
    }
    return ORDER_ID_RE.test(document.body ? document.body.innerText : "");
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

  function safeUrl(url) {
    const trimmed = String(url || "").trim();
    if (!trimmed) return "";
    try {
      return new URL(trimmed, location.href).href;
    } catch (_error) {
      return "";
    }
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
      shopUrl: getFieldValue("shopUrl"),
      expireAt,
      validityDays,
      cardSecretRaw: getFieldValue("cardSecretRaw"),
      merchantContact: sanitizeMerchantContact(getFieldValue("merchantContact")),
      notes: getFieldValue("notes"),
      sourceOrderUrl: sanitizeSourceOrderUrl(getFieldValue("sourceOrderUrl") || getSourceOrderUrl()),
      sourceResultUrl: getFieldValue("sourceResultUrl") || getSourceResultUrl(getFieldValue("orderId"))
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
    const resultUrl = getFieldValue("sourceResultUrl") || getSourceResultUrl(orderId);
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
      add(DEFAULT_QUERY_PASSWORD);
      const keyword = new URL(location.href).searchParams.get("keywords");
      add(keyword);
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
    if (!url) return "";
    try {
      return new URL(url, baseUrl || location.href).href;
    } catch (_error) {
      return "";
    }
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

    const absoluteShopUrl = shopLink ? new URL(shopLink.getAttribute("href"), resultUrl).href : "";
    const shopName = shopLink ? normalizeWhitespace(shopLink.textContent) : "";
    const productLink = Array.from(doc.querySelectorAll("a[href]")).find((anchor) => {
      const href = anchor.getAttribute("href") || "";
      return href.includes("/item/");
    });

    return {
      cardSecretRaw: cardLines.join("\n"),
      merchantContact: contactLines.join("\n"),
      productName: productLine ? productLine.replace(/^商品[^：:]*[：:]\s*/, "") : "",
      productUrl: productLink ? new URL(productLink.getAttribute("href"), resultUrl).href : "",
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

  function fillDefaultQueryPassword(root = document) {
    const scope = root.querySelectorAll ? root : document;
    const inputs = root.matches?.("input") ? [root] : [];
    inputs.push(...Array.from(scope.querySelectorAll("input")));
    inputs.forEach((input) => {
      const descriptor = [
        input.getAttribute("placeholder"),
        input.getAttribute("aria-label"),
        input.getAttribute("name"),
        input.id,
        input.closest("label")?.textContent
      ].join(" ");

      if (!/(安全密码|查询密码|查看卡密)/.test(descriptor)) return;
      if (/验证码/.test(descriptor) && !/(密码|卡密)/.test(descriptor)) return;
      if (input.value) return;

      setNativeInputValue(input, DEFAULT_QUERY_PASSWORD);
    });
  }

  function startDefaultPasswordAutoFill() {
    if (passwordFillTimer) return;
    passwordFillTimer = window.setInterval(() => fillDefaultQueryPassword(), 500);
  }

  function setNativeInputValue(input, value) {
    const valueSetter = Object.getOwnPropertyDescriptor(input, "value")?.set;
    const prototypeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    const setter = valueSetter || prototypeSetter;
    if (setter) setter.call(input, value);
    else input.value = value;

    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function enhancePage() {
    if (!isOrderPageLike()) {
      removeEnhancements();
      return;
    }
    collectOrderRows().forEach((row) => {
      const info = extractOrderInfo(row);
      if (!info) return;
      row.setAttribute(ENHANCED_ATTR, "true");
      renderOrderEnhancement(row, info);
    });
  }

  function removeEnhancements() {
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

  function scheduleEnhance() {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(enhancePage, 120);
  }

  async function start() {
    if (!window.LdxpStorage || !isOrderPageLike()) return;
    orders = await window.LdxpStorage.getOrders();
    const sanitized = sanitizeStoredOrdersForPrivacy(orders);
    if (sanitized.changed) {
      orders = sanitized.orders;
      await window.LdxpStorage.setOrders(orders);
    }
    fillDefaultQueryPassword();
    startDefaultPasswordAutoFill();
    enhancePage();
    refreshOrderMetadata();
    observer = new MutationObserver((mutations) => {
      let shouldEnhance = false;
      mutations.forEach((mutation) => {
        Array.from(mutation.addedNodes).forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          if (!node.closest?.(".ldxp-drawer") && !node.closest?.(".ldxp-order-panel")) shouldEnhance = true;
          fillDefaultQueryPassword(node);
        });
      });
      if (shouldEnhance) scheduleEnhance();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    routeTimer = window.setInterval(() => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      orderMetadata = {};
      orderMetadataKey = "";
      orderMetadataPromise = null;
      fillDefaultQueryPassword();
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
