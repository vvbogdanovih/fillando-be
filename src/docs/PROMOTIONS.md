# Promotions («акція», TD-0012) and coupons

## Promotions are derived, never stored

A variant's sale lives in `promo_percent` / `promo_ends_at`; the public `sale_price` (and the
catalogue's filter/sort key) is computed on every read by `src/modules/product/promo-pricing.ts` —
a JS rule (`activePromo`) and its aggregation twin (`publicPromoProjection`, `effectivePriceExpr`),
kept in parity by `product-variant-promo.int-spec.ts`.

- Never fold a promo into `price` (the Prom sync rewrites it every 30 minutes) and never store
  `sale_price`.
- Every retail read path goes through that module — `toPublicVariant`, the
  catalogue/search/price-sheet projections, the cart, `buildOrderItems`, the feed builder, the
  partner catalogue. The one deliberate exception is the admin price list PDF
  (`findPriceListRows`), a stock extract at the regular price — wholesale terms are agreed with
  the buyer, not printed (owner, 2026-11-06), and do not stack on a retail sale.
- A percent that rounds to no saving (sale ≥ price, or 0) is no promotion on either side —
  Merchant rejects a `sale_price` that is not lower than `price`.
- A promo write raises `FeedRefreshSignal` so the Merchant feed is rebuilt before the hour;
  `PromoExpiryCronService` (every 10 min, `RUN_CRON`) handles promos that end on their own date
  (see `MERCHANT_FEED.md`).

Public field shapes: `API_AND_SWAGGER.md` (public variant allowlist), `CART_FLOW.md`.

## Coupons never stack on a promotion

`src/modules/order/coupon-pricing.ts`, `couponDiscountAmount` (rule revised by the owner
2026-10-05): on each line the larger of the two discounts wins, both measured from `list_price` —
a −10 % sale met by a −15 % coupon ends at 15 % off the regular price, and a coupon no larger
than the sale adds nothing to that line. `discount_amount` is the sum of what the coupon adds,
and `COUPON_NOT_APPLICABLE` when that is 0. Both `create` and the admin `update` price it over the
same `orderItems`, and the storefront's `couponDiscountAmount` in `price.utils.ts` is its mirror.
