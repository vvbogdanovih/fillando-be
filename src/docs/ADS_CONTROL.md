# Ads control — which SKUs are advertised

Owner decision 2026-12-15. Admin page «Реклама товарів» (`/admin/ads` on the frontend), module
`src/modules/ads-control/`.

## What it does

Every SKU has an advertising mode:

| Mode | Meaning | Who decides |
| --- | --- | --- |
| `auto` (default, no document) | advertised; the rules watch it | rules propose, the owner confirms |
| `always` | advertised; never proposed | owner |
| `off` | out of paid Shopping ads, still on the site and in free listings | owner |

By default the module **only advises**: nothing is switched off without the owner's click. The
owner can switch the **autopilot** on (see below); it acts only on `auto` SKUs and never touches
a pinned one.

## Data

- Per-SKU results come from Google Ads (`shopping_performance_view`, read-only, the same
  `GoogleAdsClient` as the analytics) for the last 28 whole Kyiv days ending yesterday. One read
  is kept in memory for 30 minutes. Without a configured client, or when Google fails, the page
  still works: `stats_error` says why and the figures are zero.
- The key everywhere is the **lower-cased SKU** — the feed's `g:id`, which Google Ads returns
  lower-cased as `segments.product_item_id`.
- `ads_product_modes` (`_id` = lower-cased SKU): `mode`, `decided_at`, `snoozed_until`,
  `auto_off_until` (the autopilot's temporary switch-off; the mode stays `auto`).
  Deliberately **not** on `product_variants`: catalogue writes replace variant documents, and the
  switch must survive them.
- `ads_journal`: one entry per action — the owner's (`mode`, `snooze`) or the autopilot's
  (`auto_off`, with `actor: 'auto'` and the figures in `reason`) — with `reverted_at`.
- `ads_settings` (`_id: 'rules'`): `min_clicks` (80), `min_roas_percent` (500), `snooze_days` (30),
  `autopilot` (false), `retry_days` (30), `max_off_per_day` (3).

## Rules (`ads-control.compute.ts`)

A SKU is proposed for switching off when it is `auto`, not snoozed, has at least `min_clicks`
clicks in the window and its return (`conversions_value / cost`, whole percent) is below
`min_roas_percent`. A SKU with no spend is never proposed. The return is Google's conversion
value, which overstates shop revenue — hence the conservative default threshold.

## Autopilot

`AdsAutopilotCronService` runs `AdsControlService.runAutopilot()` every hour at :35 (`RUN_CRON`
only). The pass does nothing unless `autopilot` is on and Google answered with fresh figures. It
takes the current proposals, costliest first, and sets `auto_off_until = now + retry_days` on
them — at most `max_off_per_day` per Kyiv day, counted from the journal, so a broken report
cannot empty the campaign overnight. While held off a SKU is not proposed; when the hold ends it
is advertised again and judged on new clicks only (the 28-day window has moved on).

The owner stays in charge: any mode chosen in the table ends a hold, and undoing an `auto_off`
journal entry brings the SKU back **and snoozes it** for `snooze_days` — otherwise the next pass
would switch it off again on the same figures.

## Endpoints (ADMIN only)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/admin/ads` | period, totals, rules, every active SKU with figures / mode / proposal, last 50 journal entries |
| PATCH | `/admin/ads/products/:sku` | `{ mode }` — set the mode; clears a snooze |
| POST | `/admin/ads/products/:sku/snooze` | «Залишити»: no proposal for `snooze_days` |
| PUT | `/admin/ads/rules` | the thresholds, the autopilot switch and its two limits |
| POST | `/admin/ads/journal/:id/revert` | undo one entry; 409 when the SKU's mode was changed again later |

## Effect on the Merchant feed

`FeedService.generate` reads `AdsControlService.offSkus()` (mode `off`, or an unexpired autopilot hold) and the builder adds
`<g:excluded_destination>Shopping_ads</g:excluded_destination>` to those items. The item stays in
the feed, so free listings keep it. A change to or from `off` raises `FeedRefreshSignal`; Google
applies it at its next fetch of the feed. The Ads account itself is never written to.
