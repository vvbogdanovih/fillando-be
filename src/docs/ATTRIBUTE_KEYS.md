# Attribute keys

`generateAttrKey(label)` in `src/common/utils/attribute.utils.ts` derives `products.attributes[].k`
and `categories.required_attributes[].key` from the label on every save (`ProductService.create`/
`update`, `CategoryService.mapRequiredAttributes`). It first consults `ATTR_KEY_OVERRIDES`
(normalized label → key; normalization = NFC, trim, whitespace collapsed to single spaces,
lower-case) and falls back to Ukrainian→Latin transliteration otherwise. Schema details:
`DATA_MODELS.md` (`RequiredAttribute`, `Attribute`).

The overridden keys are the catalogue filter dimensions from TD-0002 §5.2.1 (`fillando-meta` repo,
`docs/designs/TD-0002-catalog-taxonomy-and-landings.md`): migrations write them, landings pin them
and the storefront filters by them, so they must be stable English identifiers rather than
transliterated Ukrainian.

| Label               | Key              |
| ------------------- | ---------------- |
| Тип пластику        | `polymer`        |
| Ефект поверхні      | `finish`         |
| Армування           | `reinforcement`  |
| Серія               | `series`         |
| Котушка в комплекті | `spool_included` |
| Вага філаменту      | `vaha`           |

The last row is not a TD-0002 dimension. It pins an existing key across a label change: the
mock's specification row reads «Вага філаменту», the stored label is «Вага», and the key is
recomputed from the label on every save — so renaming the label, in the admin or by migration,
would move `vaha` to `vaha_filamentu` and drop the dimension out of the sidebar, the facets and
any landing pinning it. Both labels therefore resolve to `vaha` (Plan-0005 I-27).

## Rules

- Keys are never supplied by the client — they are always derived from the label server-side.
- Adding a catalogue filter dimension requires matching entries in `ATTR_KEY_OVERRIDES` here and
  frontend `toAttrKey` in `fillando-fe/src/common/utils/slug.utils.ts`. If existing stored keys
  must change, create a dedicated migration with a dry-run and verification; changing the
  override only affects subsequent saves.
- `Product.variant_type.key` is the exception to "derived server-side": `VariantTypeDto.key` is a
  plain `@IsString()` that `ProductService.create`/`update` store verbatim, so the frontend is its
  only author. A later save does not repair it, which is why the migration renames it too —
  otherwise it stops matching the `attributes[].k` it points at.
- Attribute values must not contain commas: the catalogue query splits multi-value filters
  (`?polymer=PLA,PETG`) on `,`.
