# Testing

## Commands

```bash
yarn test                # unit tests (*.spec.ts, no DB — includes *.controller.rbac.spec.ts)
yarn test:watch          # unit tests in watch mode
yarn test:cov            # with coverage report
yarn test -- path/to/file.spec.ts   # a single file
yarn test:db:up          # disposable MongoDB 7 for integration tests (127.0.0.1:27018)
yarn test:integration    # *.int-spec.ts against it (test/jest-integration.json)
yarn test:db:down        # stop and remove it (data lives on tmpfs, discarded automatically)
```

Integration specs connect via `test/integration-db.ts` (`connectTestDb` / `dropTestDb`,
`TEST_DATABASE_URL`, default `mongodb://127.0.0.1:27018/fillando-test`) — never to
`DATABASE_URL`. `docker-compose.test.yml` is separate from the local development database
(`docker-compose.local.yml`, see README) and disposable.

## Test-only shims — do not remove

### Loopback listen (`test/jest.setup.ts`)

`test/jest.setup.ts` makes every Nest test application listen on `127.0.0.1` once `init()`
resolves, and turns keep-alive off on Node's shared `http.globalAgent`. supertest's own
`listen(0)` binds the wildcard address and then connects to 127.0.0.1 — on macOS that port may
already be taken on 127.0.0.1 by another process on the machine, which then answers the test
(empty 404, 401, «socket hang up», a hung request: the integration flakes of Plan-0010 D06.6).
Do not remove it, and always `app.close()` an app a suite creates.

### ESM dependencies and the mongodb driver (2026-12-07, dependency audit)

Both live in the Jest configs and `test/jest.setup.ts`:

- `sanitize-html` ≥ 2.17.7 sits on an ESM-only `htmlparser2` (and `domhandler`, `domutils`,
  `dom-serializer`, `domelementtype`, `entities`), so `transformIgnorePatterns` lets `ts-jest`
  (`allowJs`) compile exactly those to CommonJS — Node itself loads them through `require(esm)`.
- mongodb ≥ 7.9 loads `os` with a dynamic `import()` that Jest's CommonJS sandbox refuses (the
  driver then sends an empty handshake: «Missing required sub-document 'driver'»), so the setup
  file resolves its runtime adapter with `require`.

Do not switch to `--experimental-vm-modules` instead: it makes the parser above load as real ESM
and breaks every suite importing `sanitize-html`.

## Prettier pin

`prettier` is pinned exactly (3.8.3): a newer one reformats union types across `src/` on the next
`yarn lint` (which runs `--fix`).
