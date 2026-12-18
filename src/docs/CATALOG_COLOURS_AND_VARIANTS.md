# Catalogue colours, landings and variant identity

TD-0002 (`fillando-meta`): `colors` is the colour dictionary and `landings` the SEO pages over a
category. Schemas: `DATA_MODELS.md`. Rules that are easy to break:

## Colour family is a denormalized copy; no transactions

`ProductVariant.color_family` is a denormalized copy of `Color.family`. `ColorService.update`
writes the dictionary **first** and backfills the variants **second**. That order is the
compensation for a missing transaction: this deployment runs a **standalone MongoDB**, where
`session.withTransaction` fails outright, so the design's "one transaction" (TD-0002 §5.2.2) is
not available. Because the dictionary is the source of truth, a failed backfill is repairable —
re-issuing the same `PATCH /colors/:id` backfills again, since the update filters on drift rather
than on a changed value. Making transactions possible means converting the server to a
single-node replica set. Repository side: `REPOSITORY_PATTERN.md` §7.

## Public landing reads filter active only

Landing reads come in two flavours: the public ones (`GET /landings`, `/landings/slugs`,
`/landings/slug/:categorySlug/:landingSlug`) filter `status: 'active'`; the draft-exposing ones
(`GET /landings/admin`, `GET /landings/:id`) are ADMIN-only. Never widen a public one to all
statuses — that is the defect Plan-0003 closed for products.

## Variant identity — dictionary display name, stable slug

After the (now retired) `normalize-variant-colors.js` migration, `ProductVariant.v_value` holds the
canonical English colour (`colors.name_en`) and the shopper-facing `name` is
`"<product> — Чорний (Black)"` (Ukrainian first, `colors.name_en` in brackets, collapsed when the
two are the same word). `ProductService.variantName` therefore prefers the dictionary spelling
and treats `v_value` as the fallback for variants that carry no colour; the initial slug comes
from `v_value` and is retained on subsequent edits. Deriving `name` from `v_value` instead renames
migrated variants to English on the next ordinary save — silently, one product per edit, and
visible in the catalogue listing, the price sheet, the `ItemList` markup and the cart.

Two related rules live in the same code path:

- **Existing slugs are stable**: product renames and variant value/colour edits update display
  names only. Slugs are generated on creation; renames neither reserve new addresses nor park
  variants on temporary URLs. An intentional URL change uses the redirect-backed operation
  (`POST /routes/{variants|categories|landings}/:id/slug-change`, Plan-0010 B07 —
  `CATALOG_ROUTES.md`), never an ordinary name edit.
- **`'field' in dto` is always true**: `target: ES2023` gives every declared DTO field an own
  property, so `'field' in dto` is true even when the client never sent it. Compare against
  `undefined` instead (`dto.v_value !== undefined`); the old `in` check made a stock-only PATCH
  rewrite the variant's name and slug, and stamped `price_updated_at` / `stock_updated_at` —
  both public, the latter as the price sheet's "synced" column — on edits that touched neither.
