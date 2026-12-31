# Google Ads and Google Analytics 4 (read-only)

Both are read with one Google service account. Nothing in the Ads account or the GA4 property can
be changed from here. Which SKUs are advertised is a separate module: `ADS_CONTROL.md`.

## Environment

| Variable | Meaning |
| --- | --- |
| `GOOGLE_ADS_CUSTOMER_ID` | Ads account; with the service account enables the admin analytics totals |
| `GOOGLE_SERVICE_ACCOUNT_BASE64` or `GOOGLE_SERVICE_ACCOUNT_FILE` | service account key (never print it) |
| `GOOGLE_ANALYTICS_PROPERTY_ID` | numeric GA4 property ID (not `G-…`) for `yarn ga:query` |
| `RUN_CRON` | the hourly `google_ads_days` sync registers only with it |

All are optional and declared in `src/common/constants/env.constant.ts`.

## Google Ads

`GoogleAdsClient` (`src/modules/order/business/google-ads.client.ts`) signs in with the service
account and calls `googleAds:search` only.

- `daily()` feeds the admin analytics: `GoogleAdsSyncService` copies shop-wide totals into
  `google_ads_days` (one document per Kyiv day) every hour at :20 for the last 30 days and for
  366 days on start, zero-filling days Google reports nothing for; it registers only with
  `RUN_CRON` and a configured client. There is no manual import.
- For advice on advertising pull live figures instead of asking for a CSV:
  - `yarn -s ads:totals <from> <to>` — account totals (`scripts/check-google-ads.ts`);
  - `yarn -s ads:query "SELECT … FROM campaign | shopping_performance_view | search_term_view …"` —
    any GAQL report as JSON, money in micros (`scripts/google-ads-query.ts`).
- Google's conversion value is not shop revenue: real money is completed-and-paid orders
  (`GET /admin/analytics`).

## Google Analytics 4

`yarn -s ga:query '<runReport body as JSON>'` (`scripts/google-analytics-query.ts`) prints any GA4
report as flat JSON rows — channels, landing pages, the
`view_item → add_to_cart → begin_checkout → purchase` funnel, items by `itemId` (= SKU = the feed's
`g:id`). `--realtime` reads the last 30 minutes, `--metadata` lists every dimension and metric.

- It signs in with the same service account through `googleAccessToken('…/analytics.readonly')`
  and needs `GOOGLE_ANALYTICS_PROPERTY_ID`; the account is a Viewer of the property.
- Nothing in `src/` reads GA4 — it is a tool for analysis only.
- GA4 counts only visitors the tag saw and models the rest under Consent Mode, so its revenue is
  not shop revenue either: money is `GET /admin/analytics`.
- Access: the service account could not be added in the GA4 interface («адреса не відповідає
  обліковому запису Google»); access was granted through the Admin API method
  `properties.accessBindings.create` (v1alpha) from the owner's account.

## Build boundary

The scripts live outside `src/` and must stay out of the build (`tsconfig.build.json` `include`),
or the entry point moves to `dist/src/main.js` and the container cannot start. Script list:
`scripts/README.md`.
