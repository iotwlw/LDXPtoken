(function initLdxpStorage(global) {
  "use strict";

  const STORAGE_KEY = "orders";
  const FALLBACK_KEY = "ldxp-order-registrar";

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

  function localFallbackRead() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(FALLBACK_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_error) {
      return {};
    }
  }

  function localFallbackWrite(orders) {
    if (!global.localStorage) return Promise.resolve();
    global.localStorage.setItem(FALLBACK_KEY, JSON.stringify(orders || {}));
    return Promise.resolve();
  }

  function chromeGet() {
    return new Promise((resolve) => {
      global.chrome.storage.local.get({ [STORAGE_KEY]: {} }, (result) => {
        resolve(result && result[STORAGE_KEY] ? result[STORAGE_KEY] : {});
      });
    });
  }

  function chromeSet(orders) {
    return new Promise((resolve) => {
      global.chrome.storage.local.set({ [STORAGE_KEY]: orders || {} }, resolve);
    });
  }

  async function getOrders() {
    if (hasChromeStorage()) return clone(await chromeGet());
    return clone(localFallbackRead());
  }

  async function setOrders(orders) {
    const nextOrders = clone(orders);
    if (hasChromeStorage()) return chromeSet(nextOrders);
    return localFallbackWrite(nextOrders);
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

  global.LdxpStorage = {
    getOrders,
    setOrders,
    saveOrder,
    deleteOrder
  };
})(window);
