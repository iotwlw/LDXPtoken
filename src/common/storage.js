(function initLdxpStorage(global) {
  "use strict";

  const ORDERS_KEY = "orders";
  const WATCH_ITEMS_KEY = "watchItems";
  const QUERY_ASSIST_KEY = "queryAssist";
  const FALLBACK_KEYS = {
    [ORDERS_KEY]: "ldxp-order-registrar",
    [WATCH_ITEMS_KEY]: "ldxp-watch-items",
    [QUERY_ASSIST_KEY]: "ldxp-query-assist"
  };

  function hasChromeStorage() {
    return Boolean(
      global.chrome &&
        global.chrome.storage &&
        global.chrome.storage.local &&
        typeof global.chrome.storage.local.get === "function"
    );
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value || {}));
  }

  function localFallbackRead(key) {
    try {
      const raw = global.localStorage && global.localStorage.getItem(FALLBACK_KEYS[key]);
      return raw ? JSON.parse(raw) : {};
    } catch (_error) {
      return {};
    }
  }

  function localFallbackWrite(key, value) {
    if (!global.localStorage) return Promise.resolve();
    global.localStorage.setItem(FALLBACK_KEYS[key], JSON.stringify(value || {}));
    return Promise.resolve();
  }

  function chromeGet(key) {
    return new Promise((resolve) => {
      global.chrome.storage.local.get({ [key]: {} }, (result) => {
        resolve(result && result[key] ? result[key] : {});
      });
    });
  }

  function chromeSet(key, value) {
    return new Promise((resolve) => {
      global.chrome.storage.local.set({ [key]: value || {} }, resolve);
    });
  }

  async function getBucket(key) {
    if (hasChromeStorage()) return clone(await chromeGet(key));
    return clone(localFallbackRead(key));
  }

  async function setBucket(key, value) {
    const nextValue = clone(value);
    if (hasChromeStorage()) return chromeSet(key, nextValue);
    return localFallbackWrite(key, nextValue);
  }

  async function getOrders() {
    return getBucket(ORDERS_KEY);
  }

  async function setOrders(orders) {
    return setBucket(ORDERS_KEY, orders);
  }

  async function saveOrder(order) {
    if (!order || !order.orderId) {
      throw new Error("保存订单失败：缺少订单ID");
    }

    const orders = await getOrders();
    const existing = orders[order.orderId] || {};
    const now = new Date().toISOString();

    orders[order.orderId] = {
      ...existing,
      ...order,
      orderId: order.orderId,
      createdAt: existing.createdAt || order.createdAt || now,
      updatedAt: now
    };

    await setOrders(orders);
    return orders[order.orderId];
  }

  async function deleteOrder(orderId) {
    const orders = await getOrders();
    delete orders[orderId];
    await setOrders(orders);
    return orders;
  }

  function normalizeUrl(value) {
    const trimmed = String(value || "").trim();
    if (!trimmed) return "";
    try {
      const url = new URL(trimmed);
      const isAllowedProtocol =
        url.protocol === "https:" || url.protocol === "http:" || (global.location && global.location.protocol === "file:" && url.protocol === "file:");
      if (!isAllowedProtocol) return "";
      url.hash = "";
      if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
      return url.href;
    } catch (_error) {
      return "";
    }
  }

  function getWatchItemId(item) {
    const type = item && item.type ? String(item.type) : "link";
    const url = normalizeUrl(item && (item.url || item.itemUrl || item.shopUrl));
    if (url) return `${type}:${url.toLowerCase()}`;
    return item && item.id ? String(item.id) : "";
  }

  async function getWatchItems() {
    return getBucket(WATCH_ITEMS_KEY);
  }

  async function setWatchItems(items) {
    return setBucket(WATCH_ITEMS_KEY, items);
  }

  async function saveWatchItem(item) {
    if (!item) {
      throw new Error("保存关注失败：缺少关注内容");
    }

    const id = item.id || getWatchItemId(item);
    if (!id) {
      throw new Error("保存关注失败：缺少链接");
    }

    const items = await getWatchItems();
    const existing = items[id] || {};
    const now = new Date().toISOString();

    items[id] = {
      ...existing,
      ...item,
      id,
      createdAt: existing.createdAt || item.createdAt || now,
      updatedAt: now
    };

    await setWatchItems(items);
    return items[id];
  }

  async function saveWatchItems(nextItems) {
    const items = await getWatchItems();
    const now = new Date().toISOString();

    (Array.isArray(nextItems) ? nextItems : []).forEach((item) => {
      const id = item && (item.id || getWatchItemId(item));
      if (!id) return;

      const existing = items[id] || {};
      items[id] = {
        ...existing,
        ...item,
        id,
        createdAt: existing.createdAt || item.createdAt || now,
        updatedAt: now
      };
    });

    await setWatchItems(items);
    return items;
  }

  async function deleteWatchItem(id) {
    const items = await getWatchItems();
    delete items[id];
    await setWatchItems(items);
    return items;
  }

  async function getQueryAssist() {
    return getBucket(QUERY_ASSIST_KEY);
  }

  async function setQueryAssist(settings) {
    return setBucket(QUERY_ASSIST_KEY, settings);
  }

  async function saveQueryAssist(values) {
    const existing = await getQueryAssist();
    const next = { ...existing };
    const now = new Date().toISOString();
    let changed = false;

    ["keywords", "ticket"].forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(values || {}, key)) return;
      const value = String(values[key] || "").trim();
      if (!value || next[key] === value) return;
      next[key] = value;
      changed = true;
    });

    if (!changed) return existing;

    next.createdAt = existing.createdAt || now;
    next.updatedAt = now;
    await setQueryAssist(next);
    return next;
  }

  global.LdxpStorage = {
    getOrders,
    setOrders,
    saveOrder,
    deleteOrder,
    getWatchItems,
    setWatchItems,
    saveWatchItem,
    saveWatchItems,
    deleteWatchItem,
    getWatchItemId,
    getQueryAssist,
    setQueryAssist,
    saveQueryAssist
  };
})(window);
