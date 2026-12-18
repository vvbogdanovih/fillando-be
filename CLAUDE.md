# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.
Detail lives in `src/docs/` — read the relevant file before changing a flow it describes.

## Commands

```bash
yarn start:dev           # hot reload (start:debug — with debugger)
yarn build               # compile TypeScript (start:prod runs the output)
yarn lint                # ESLint with auto-fix
yarn format              # Prettier
yarn test                # unit tests (*.spec.ts, no DB); single file: yarn test -- path/to/file.spec.ts
yarn test:db:up          # disposable MongoDB 7 for integration tests (127.0.0.1:27018)
yarn test:integration    # *.int-spec.ts against it
yarn test:db:down
```

**Databases.** Integration specs connect via `test/integration-db.ts` (`TEST_DATABASE_URL`, default
`mongodb://127.0.0.1:27018/fillando-test`) — never to `DATABASE_URL`. Local development:
`yarn db:up` / `yarn db:down` (`docker-compose.local.yml`, `DATABASE_URL=mongodb://127.0.0.1:27019/fillando`,
data in `.local/mongo-8/`). `yarn db:pull-prod` (`scripts/db-pull-prod.cjs`) dumps production into
`dumps/` and replaces the local database; it refuses any non-loopback target. Dumps contain personal
data — never commit or share them. `--dump-only` / `--from <archive>` for an emergency copy or a kept archive.

**Test shims** (`src/docs/TESTING.md`): don't remove the shims in `test/jest.setup.ts` and the Jest
configs (loopback listen, ESM `sanitize-html` deps, mongodb `os` import), always `app.close()` an app a
suite creates, don't use `--experimental-vm-modules`, and keep `prettier` pinned at 3.8.3.

## Architecture

NestJS + MongoDB (Mongoose). No global prefix (nginx adds `/api` in production). Swagger at `/swagger`. Under `src/`:

- `app.module.ts` — root module, imports the feature modules
- `common/` — configs, constants, decorators, guards, passport strategies, types, services
- `database/mongoose/schemas/` — one schema file per domain; `repositories/` — `base.repository.ts` + concrete repos; `mongoose.filter.ts` — global exception filter
- `modules/` — feature modules
- `docs/` — internal dev documentation

**Request flow:** `HTTP → Controller → Service → Repository → MongoDB` (`src/docs/REPOSITORY_PATTERN.md`).

## Rules any edit can break

- **Env vars** are validated at startup by the Zod schema in `src/common/constants/env.constant.ts`;
  declare every var there before use. List and meaning: README «Environment Variables».
- **Auth**: JWT from the `access_token` cookie + Google OAuth; tokens are `httpOnly` cookies, refresh
  tokens stored SHA256-hashed in `refresh_tokens` (`src/docs/AUTH_FLOW.md`). Protected routes use
  `JwtAuthGuard`; admin-only add `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles(Role.ADMIN)`.
  `RolesGuard` is default-deny; `@Roles` takes `Role[]`, not strings (`src/docs/RBAC.md`).
- **Rate limiting** is opt-in per handler (`ThrottlerGuard` + `@Throttle`), no global guard
  (`src/docs/API_AND_SWAGGER.md` §4a).
- **Enums** (`Role`, `AuthMethod`) come from `src/common/types/enums.ts`, not from any ORM client.
- **Attribute keys** are derived server-side from the label by `generateAttrKey` (`ATTR_KEY_OVERRIDES`
  first) — never accepted from the client; a new filter dimension needs matching entries here and in the
  frontend `toAttrKey`. Attribute values must not contain commas. `src/docs/ATTRIBUTE_KEYS.md`.
- **Standalone MongoDB — no transactions.** Write the source of truth first, derived copies second,
  filtering on drift (`ColorService.update`; `src/docs/REPOSITORY_PATTERN.md` §7).
- **Public reads filter `status: 'active'`**; draft-exposing reads are ADMIN-only. Never widen a public one.
- **`'field' in dto` is always true** (ES2023 own properties) — compare with `undefined`.
- **Slugs are stable**: renames change display names only; a URL change goes only through
  `POST /routes/{variants|categories|landings}/:id/slug-change` (`src/docs/CATALOG_ROUTES.md`).
  Variant naming prefers the colour dictionary over `v_value`: `src/docs/CATALOG_COLOURS_AND_VARIANTS.md`.
- **Promotions are derived, never stored**: never fold a promo into `price` or store `sale_price`; every
  retail read goes through `src/modules/product/promo-pricing.ts`. Coupons never stack on a promo.
  `src/docs/PROMOTIONS.md`.
- **Catalogue transition is complete**: don't recommend `yarn migrate*` or recreate old seed
  dictionaries; a new environment restores a current dump (`scripts/README.md`, `src/docs/CATALOG_RELEASE.md`).

## Google Ads / GA4 (read-only) and ads control

For advertising advice pull live figures (details: `src/docs/GOOGLE_ADS_AND_GA4.md`):

```bash
yarn -s ads:totals <from> <to>          # account totals
yarn -s ads:query "SELECT … FROM …"     # any GAQL report as JSON, money in micros
yarn -s ga:query '<runReport JSON>'     # any GA4 report; --realtime, --metadata
```

Conversion value in Google ≠ shop revenue — money is `GET /admin/analytics`. These scripts live outside
`src/` and must stay out of `tsconfig.build.json` `include`, or the container cannot start. Which SKUs
are advertised (`src/modules/ads-control/`, autopilot): `src/docs/ADS_CONTROL.md`.

## Endpoint & Swagger Conventions

Follow `src/docs/API_AND_SWAGGER.md`:

1. **Paths** → `src/common/constants/endpoints.constant.ts` (single source of truth for all URLs)
2. **Operation text** → `src/common/constants/docs/api-operation.constant.ts` — `summary`/`description` per endpoint
3. **Property docs** → `src/common/constants/docs/api-property.constant.ts` — shared DTO field metadata
4. **Controller** — `@Controller(ENDPOINTS.X.BASE)`, `@ApiTags(ENDPOINTS.X.BASE)`, `@ApiOperation(API_OPERATION.X.Y)`
5. **DTOs** — `class-validator` for validation, `@ApiProperty(API_PROPERTY.X)` for Swagger

## API Contract

After adding or modifying any endpoint, controller, or DTO run `yarn spec:export` — it updates
`openapi.json`, which the frontend agent relies on. The document comes from
`src/common/swagger/openapi-document.ts`: security marks are derived from the guards, so a new
authentication guard must be mapped in `markOf` there, or its routes are documented as public.

## Documentation & Flow Integrity

Before finishing any task, check whether the changes affect a documented flow, API contract, or data structure.

- If a documented flow changes → update the relevant file in `src/docs/` before considering the task done.
- If a new flow, module, or endpoint is added and no doc exists → suggest creating a new file in `src/docs/`.
- Changes to request/response shapes, auth behaviour, or repository contracts always require a doc check.

A task is **not done** until the documentation reflects the current reality.

## Prettier Config

Tabs, no semicolons, single quotes, no trailing comma, print width 100, arrow parens avoided.
