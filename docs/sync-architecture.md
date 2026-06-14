# LDXP Sync Architecture

## Goal

The extension is the collector. The standalone web page is the viewer. They exchange only public catalog data: shops, products, prices, stock, focused shop flags, and anonymous ratings.

Order records, card secrets, merchant contacts, notes, and query-assist values stay in extension storage and are not part of the web snapshot.

## Current Data Flow

```text
pay.ldxp.cn item/shop/order pages
    |
    v
src/content/content.js scans current page
    |
    v
src/common/storage.js saves watchItems in chrome.storage.local
    |
    v
src/dashboard/dashboard.js builds a safe catalog snapshot
    |
    +--> same-extension localStorage key: ldxp-web-snapshot
    |        |
    |        v
    |    chrome-extension://.../web/index.html reads the snapshot
    |
    +--> exported JSON file
             |
             v
         standalone web/index.html imports the snapshot
```

## Snapshot Contract

The shared browser-global helper is `web/catalog.js`.

Snapshot shape:

```json
{
  "schemaVersion": 1,
  "type": "ldxp.catalog.snapshot",
  "createdAt": "2026-06-14T00:00:00.000Z",
  "source": "ldxptoken-extension",
  "sourceName": "LDXP Token extension dashboard",
  "summary": {
    "shops": 1,
    "products": 2,
    "inStockProducts": 1,
    "outOfStockProducts": 1
  },
  "items": []
}
```

Allowed item fields:

- Shop: `id`, `type`, `source`, `sourceName`, `name`, `shopName`, `url`, `shopUrl`, `telegram`, `shopSellCount`, `products`, `productCount`, `inStockProductCount`, `status`, `availabilityLabel`, `focused`, `anonymousRating`, `sourceUpdatedAt`, `lastCheckedAt`
- Product: `id`, `type`, `source`, `sourceName`, `name`, `productName`, `url`, `itemUrl`, `shopName`, `shopUrl`, `telegram`, `category`, `group`, `price`, `stockCount`, `salesCount`, `status`, `availabilityLabel`, `sourceUpdatedAt`, `lastCheckedAt`

Disallowed fields:

- `orders`
- `cardSecretRaw`
- `merchantContact`
- `notes`
- `queryAssist`
- `keywords`
- `ticket`

## Current Sync Modes

### Extension-hosted web page

Click `同步网页` in the extension dashboard.

The dashboard writes a normalized snapshot to the shared extension-page `localStorage` key `ldxp-web-snapshot`, then opens `web/index.html` inside the extension origin. This is the closest no-backend version of direct sync.

### Standalone deployed web page

Click `导出网页 JSON` in the extension dashboard, then import that file in the standalone `web/index.html`.

This works when the web page is hosted outside the extension because normal websites cannot read `chrome.storage.local` or the extension origin's `localStorage`.

## Refresh Semantics

The web page now merges public-directory refreshes into the current snapshot instead of replacing it. Duplicate shops and products are deduped by normalized URL/id. This preserves manually collected extension data while still updating public catalog data.

## Future Backend Sync

True automatic sync to a hosted web page requires a backend:

```text
extension dashboard
    |
    | POST /api/snapshots
    v
API + database
    |
    | GET /api/snapshots/latest
    v
hosted web page
```

Minimum API:

- `POST /api/snapshots`: accepts `ldxp.catalog.snapshot`, requires an auth token, rejects disallowed fields.
- `GET /api/snapshots/latest`: returns the latest accepted snapshot.

This should be added only when cross-device or hosted-page automatic sync is required.
