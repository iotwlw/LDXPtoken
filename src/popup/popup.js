(function initPopup() {
  "use strict";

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

  function toTimestamp(dateText) {
    if (!dateText) return 0;
    const normalized = String(dateText).replace(" ", "T");
    const time = new Date(normalized).getTime();
    return Number.isNaN(time) ? 0 : time;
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

  function getAverageDays(orders) {
    const days = orders.map((order) => Number(order.validityDays)).filter((value) => !Number.isNaN(value));
    if (!days.length) return "-";
    return `${Math.round(days.reduce((sum, value) => sum + value, 0) / days.length)}天`;
  }

  function renderMetrics(orders, shops) {
    document.querySelector("[data-total-orders]").textContent = String(orders.length);
    document.querySelector("[data-total-shops]").textContent = String(shops.length);
    document.querySelector("[data-average-days]").textContent = getAverageDays(orders);
  }

  function renderShops(shops) {
    const list = document.querySelector("[data-shop-list]");
    const empty = document.querySelector("[data-empty]");
    list.innerHTML = "";
    empty.hidden = shops.length > 0;

    shops.forEach((shop) => {
      const row = document.createElement("article");
      row.className = "shop-row";
      row.innerHTML = `
        <div>
          <h3 class="shop-row__name" title="${escapeHtml(shop.shopName)}">${escapeHtml(shop.shopName)}</h3>
          <p class="shop-row__meta">
            ${shop.count} 次 · 平均 ${shop.daysCount ? Math.round(shop.totalDays / shop.daysCount) : "-"} 天 · 最近 ${escapeHtml(shop.latestOrderDate || "-")}
          </p>
        </div>
        <button class="plain-button" type="button" ${shop.shopUrl ? "" : "disabled"}>打开</button>
      `;

      row.querySelector("button").addEventListener("click", () => {
        if (shop.shopUrl) window.open(shop.shopUrl, "_blank", "noopener");
      });
      list.appendChild(row);
    });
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

  async function load() {
    const allOrders = await window.LdxpStorage.getOrders();
    const orders = Object.values(allOrders).sort((a, b) => toTimestamp(b.orderDate) - toTimestamp(a.orderDate));
    const registeredOrders = orders.filter((order) => order.shopName || order.shopUrl);
    const shops = groupByShop(registeredOrders);

    renderMetrics(orders, shops);
    renderShops(shops);
    document.querySelector("[data-export]").onclick = () => exportCsv(orders);
  }

  document.querySelector("[data-refresh]").addEventListener("click", load);
  load();
})();
