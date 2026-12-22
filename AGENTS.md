# AGENTS.md — DbUtility

`@codemastersolutions/db-utility` — Node/TypeScript CLI + library for MSSQL/MySQL/Postgres introspection and model/migration generation (Sequelize, TypeORM, Prisma, Mongoose). `README.md` = user-facing docs (pt-BR/es mirrors exist and must be updated in lockstep with `README.md`); this file = repo internals.

## Toolchain

- Node `>=18` (CI runs Node 24). pnpm only. `packageManager` pins `pnpm@12.8.1`; CI installs the same version via `pnpm/action-setup@v6`.
- TypeScript → `dist/` (ES2022, CommonJS, `strict: true`, declarations + sourcemaps). `tsconfig.json` includes `src/**/*` only and excludes `**/*.test.ts` / `**/*.spec.ts` — **test files are never type-checked** (`tsc` skips them, vitest does not type-check).
- ESLint 9 flat config (`eslint.config.mjs`); Prettier 100 col, single quote, semicolons, 2-space (`.prettierrc`).
- `pnpm-workspace.yaml` = single package `.`; `autoInstallPeers: false`, `onlyBuiltDependencies: [esbuild]`, `allowBuilds: ['@codemastersolutions/commitzero']` are pinned — do not flip. `.npmrc` also sets `autoInstallPeers=false`.

## Commands

| Task | Command |
| --- | --- |
| Unit tests (fast, no Docker) | `pnpm test` |
| Watch tests | `pnpm test:watch` |
| Coverage | `pnpm test:coverage` |
| MSSQL integration suite | `pnpm run test:integration:mssql` (needs Docker) |
| Sequelize-only / TypeORM-only | `pnpm run test:integration:mssql:sequelize` / `:typeorm` |
| Lint (src only) | `pnpm lint` |
| Format (src **and** tests, writes files) | `pnpm format` |
| Build | `pnpm build` |
| Single test file | `pnpm vitest run path/to/file.test.ts` |
| Typecheck (src only) | `pnpm exec tsc --noEmit` |

- `pnpm build` triggers `prebuild` = `rimraf dist && pnpm lint && pnpm format && pnpm test`, then `tsc`. pnpm runs pre/post scripts by default, so **`pnpm build` rewrites source formatting** and runs the whole unit suite.
- `pnpm format` is `prettier --write` over `src/**/*.ts` + `tests/**/*.ts`; `pnpm lint` covers `src/**/*.ts` only (tests are formatted but not linted).

## Tests

- `pnpm test` = `vitest run`, ~231 pass / 7 skip, ~1.5 s, no Docker.
- MSSQL Docker suites live in `tests/integration/testing/*.test.ts` and self-skip (`it.skip`) unless `DBUTILITY_RUN_DOCKER_INTEGRATION=1`; the `test:integration:mssql*` scripts set it via `cross-env`. They spin a real SQL Server container per test (random port 14000–24000) and need Docker in PATH.
- Unit tests mirror `src/` layout under `tests/unit/<area>/` (e.g. `tests/unit/generators/`). Coverage provider is `v8`; `vitest.config.mts` (note the `.mts`) excludes `src/**/*.d.ts` and `src/**/index.ts` from coverage.
- Integration tests resolve `sequelize`/`typeorm` from the workspace `node_modules` — keep them in `devDependencies`.

## Repo map

- `src/cli/index.ts` — CLI entry (`#!/usr/bin/env node`), commander wiring for `connect`, `introspect`, `models` (alias `model`), `migrations` (aliases `migration`/`migrate`), `test`, `encrypt`, `decrypt`. Loads app config at import time and runs `VersionChecker` **before** `program.parse`.
- `src/cli/helpers.ts` — all CLI-flag → config resolution (`resolveDisableForeignKeys`, `resolveDisableTableExistsCheck`, `resolveShouldRunMigrationTests`, `resolveMigrationOutputDir`, `filterSchemaByDataTables`, …). Put precedence logic here, not in `index.ts`.
- `src/config/AppConfig.ts` — app-level config (`language`, `target`, `versionCheck`, `introspection`, `migrations`) + `dotenv.config()` at module load.
- `src/config/ConfigLoader.ts` — connection config (`connection` / `connections` / env), decryption, timeout parsing.
- `src/database/ConnectionFactory.ts` + `connectors/{Mssql,Mysql,Postgres}Connector.ts` — drivers `mssql`, `mysql2`, `pg`.
- `src/database/SqlSafety.ts` — `assertSafeSql` guardrail (see Safety).
- `src/introspection/` — `Introspector.ts` (interface + `BaseIntrospector`), `MssqlIntrospector.ts`, `MysqlIntrospector.ts`, `PostgresIntrospector.ts`, `IntrospectionService.ts` (picks introspector by `config.type`), `IntrospectionLogger.ts` (writes `schema.json`/`metadata.json`), `DataExtractor.ts` (seed rows).
- `src/generators/` — `GeneratorTypes.ts` (the `SchemaGenerator` / `MigrationGenerator` / `DataMigrationGenerator` contracts), `{Sequelize,TypeORM,Prisma,Mongoose}Generator.ts`, `GeneratorWriter.ts` (write + `clean`).
- `src/testing/` — `MigrationTester.ts` (Docker orchestration, backup export), `ModelTester.ts` (writes a temp `test-*-models.ts` into the models dir, runs `npx ts-node`, deletes it), `ContainerManager.ts`, `runners/{Sequelize,TypeORM}Runner.ts`.
- `src/utils/` — `ColumnTypeUtils.ts`, `DefaultValueUtils.ts`, `IdentifierUtils.ts` (safe emission of non-identifier DB names), `IndexUtils.ts`, `TableNameUtils.ts`, `DataUtils.ts`, `topologicalSort.ts`, `PackageManager.ts` (npm/pnpm install-uninstall).
- `src/i18n/messages.ts` — every user-facing string, 3 locales (pt-BR default, `en`, `es`). Change strings here, never in callers.
- `src/errors/DbUtilityError.ts` — single error class with a `code` discriminator; `src/cli/index.ts` maps codes → localized text.
- `src/index.ts` — public library exports. Add new public API here.

## Config resolution (two loaders, one file)

- App config (`AppConfigLoader`, sync) searches cwd for `dbutility.config.json` → `db-utility.app.config.json` → `.db-utilityrc.app`; **JSON only** (`.js` throws `APP_CONFIG_FILE_FORMAT_UNSUPPORTED`). CLI `-c/--config <path>` does **not** affect app config — it always resolves from cwd.
- Connection config (`ConfigLoader.load`, async) searches `dbutility.config.json` → `db-utility.config.json` → `.db-utilityrc`; accepts `.json` **and** `.js` (CommonJS `module.exports`). `-c/--config` redirects only this one.
- The **same** `dbutility.config.json` file carries both sections (app fields + `connection`/`connections`). `connection` = fallback; `connections` = named map for `--conn <name>`.
- Precedence: CLI flags > config file > env > default (connection: overrides > file > env; app: file > env > default).
- `migrations` accepts a single object **or** an array. Array items may carry `connectionName`; an unknown name is skipped with a warning, not a hard error. `migrations.testDatabase` is **config-file only** (no env var).
- `migrations.skip: true` (per item, config-file only) ignores the whole item: no connection, no introspection, no files, no tests. `getPrimaryMigrationConfig` returns the first **non-skipped** entry.
- `connections.<name>.skip: true` (config-file only) disables a named connection: `--conn <name>` fails with `CONNECTION_SKIPPED`, and a migration item pointing at it via `connectionName` is skipped with a warning (`resolveMigrationConnectionSkipReason` in `src/cli/helpers.ts`).
- Env aliases: app config accepts both `DB_UTILITY_*` and `DBUTILITY_*`; connection env also falls back to generic `DB_TYPE`/`DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`/`DB_CONNECT_TIMEOUT_MS` — beware of unrelated `DB_*` vars in the shell.
- `dbutility.config.json` and `.env` are **gitignored** (this repo's local copies hold real encrypted connections). Only `.env.example` is tracked.
- `dbutility --init` writes a default `dbutility.config.json` in cwd (`-f/--force` to recreate).

## CLI behavior worth knowing

- `models` → `exports/models/<target>`; `migrations` → `<migrations.outputDir>/<target>` (default `db-utility-migrations/`), and the dir is **wiped** (`GeneratorWriter.clean`) before writing. `migrations` also writes `database-info.json` (type/version/db name) into the output dir.
- `test` reads `database-info.json` from the migrations dir to pick the engine/version, unless `--engines postgres:14,mysql:8` is given.
- `backup: true` (or `--backup`) forces migration tests to run even without `--test`; backups land in `exports/backups/<friendly name>/`.
- `migrations.test.logging` (default `true`) controls SQL echo; env `DB_UTILITY_MIGRATIONS_TEST_LOGGING=false` (or `DBUTILITY_MIGRATIONS_TEST_LOGGING`); `--no-sql-log` on `migrations`/`test` wins. With an array of migration items, `test.logging` is resolved from the **first** item only (per-item `testDatabase` is honored per item).
- `exportOnlyInDataTables: true` forces `disableForeignKeys: true` and requires `dataTables` in the same item. Schema-level `columns` filtering (`filterSchemaByDataTables`) runs **only** in this mode; elsewhere a `columns` entry only narrows the seed `SELECT`.
- `dataTables` entries may be `string` or `{ table, where, disableIdentity, columns }`. `disableIdentity` keeps auto-increment columns in the seed payload → MSSQL `SET IDENTITY_INSERT ON/OFF`, Postgres `setval` reset.
- `VersionChecker` probes `registry.npmjs.org` (10 s timeout, state in `~/.db-utility/version-check.json`) and **may prompt to self-update and re-exec the command** before the CLI parses args — avoid it in non-interactive runs (`versionCheck.enabled: false`).
- `MigrationTester` prompts to install the ORM if it is missing and may install it **globally** then uninstall it afterwards — expect network + filesystem side effects.

## Generated output

- Sequelize migrations are CommonJS `.js`; TypeORM migrations are `.ts` classes. The runners differ accordingly: Sequelize runner picks `.js` only; TypeORM runner picks `.ts`/`.js` and registers `ts-node` (warns if absent).
- Sequelize file names: `<timestamp><counter>-create-schema-<schema>.js`, `-create-type-<schema>-<name>.js`, `-create-<table>.js`, `-seed-<table>.js`, `-add-fks-<table>.js` — order: schemas → alias types → tables (topologically sorted by FK) → seeds → FKs. TypeORM uses `<ts+counter>-Create<Name><ts>.ts`.
- MSSQL-only extras: `sys.indexes.filter_definition` → filtered index emitted as raw `CREATE [UNIQUE] INDEX ... WHERE`; `sys.extended_properties` (`MS_Description`, class 1 = table / 2 = column) → `EXEC sp_addextendedproperty`. Both gated on `databaseType === 'mssql'`.
- Non-`dbo`/`public` schemas get their own `create-schema` migration; MSSQL alias types get `create-type` migrations.
- Index pruning in migrations (`getGeneratableIndexesDetailed`): the > 32-key-column rule applies to every dialect; the extra MSSQL-only rules (non-indexable key types `text`/`xml`/`geography`/`rowversion`/…, unbounded `maxLength = -1` varchar-family columns) apply only when `databaseType === 'mssql'`. Each drop logs `[db-utility] Dropping index …`. The same 32-column/32-key-column limit drives the introspection warnings surfaced in `metadata.json` and on the CLI.
- **Column names are not valid JS identifiers** (`Coluna 2`, `valor-c`). Generators must never interpolate a raw column name into generated code — use `src/utils/IdentifierUtils.ts` (`formatObjectKey`, `formatStringLiteral`, `formatStringLiteralList`, `formatBracketedIdentifier`, `createIdentifierMap`). Mappings differ per target:
  - Sequelize **migration**: key stays the DB column name, quoted (`'Coluna 2': { … }`) — `queryInterface.createTable` derives the column from the attribute key.
  - Sequelize **model**: sanitized attribute name + explicit `field: 'Coluna 2'`.
  - TypeORM **migration**: DB column name in `name:`/`columnNames:` (quoted literals).
  - TypeORM **entity**: sanitized property + `@Column({ name: 'Coluna 2' })`; `@Index` lists **property** names (TypeORM resolves property paths, not column names — a column name there throws `Index … contains column that is missing in the entity`).
  - Prisma: sanitized field + `@map("Coluna 2")`; `@@index`/`@@id`/`@@unique` list **field** names.
  - Mongoose: quoted schema keys (Mongo field names are the DB names).

## Safety

`assertSafeSql` (`src/database/SqlSafety.ts`) rejects `INSERT`, `DELETE`, `UPDATE`, `MERGE`, `DROP`, `TRUNCATE`, `ALTER`, `CREATE`, `GRANT`, `REVOKE`, `EXECUTE`, `EXEC`, `CALL`, plus any `SELECT` that is not metadata (`information_schema.`, ` from pg_catalog `, ` from sys.`, `SELECT 1`). Connectors accept `bypassSafety: true` — used by `DataExtractor` to read seed rows and by `getVersion()`. Recommend a **read-only** DB user.

## Encryption

- Only `host`, `port`, `username`, `password`, `database` are encrypted (AES-256-GCM + scrypt KDF, base64url `iv‖tag‖ciphertext`); `type`, `ssl`, `connectTimeoutMs`, `encrypted` stay plaintext. Encrypted `port` is a cipher string parsed back to int.
- Key from `DBUTILITY_ENCRYPTION_KEY` (aliases `DB_UTILITY_ENCRYPTION_KEY`, `DBUTILITY_CRYPTO_KEY`, `DB_UTILITY_CRYPTO_KEY`). Lost key = lost credentials.
- Mark a connection `"encrypted": true` or set `DBUTILITY_DB_ENCRYPTED=true`. CLI: `dbutility encrypt "<value>"` / `dbutility decrypt "<cipher>"`.

## Commits & release

- Conventional commits enforced by CommitZero (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`; subject ≤ 72 chars → warning, trailing period → error). `fixup!`/`squash!`/`merge`/`WIP:` prefixes bypass the check.
- Hooks are **not installed** in this clone (`.git/hooks` has only samples). One-time: `pnpm commitzero:install` → then use `pnpm commit` / `pnpm commit:push`. `pnpm commitzero:uninstall` removes them.
- Release is automated by `.github/workflows/npm-publish.yml` on push to `main`: `pnpm install --frozen-lockfile` → `pnpm test` → `pnpm run build` → `pnpm version patch` → tag + GitHub release → `pnpm publish --provenance`. Do not bump versions or push tags locally.
- After editing `package.json`, run `pnpm install` to refresh `pnpm-lock.yaml` (CI uses `--frozen-lockfile`).

## Gotchas

- `dotenv.config()` runs as an import side effect of `src/config/AppConfig.ts` **and** `src/config/ConfigLoader.ts` — `.env` loads on first import of either.
- `package.json#files` ships only `dist`, the 3 READMEs and the 3 LICENSE files. `dist/` is the published artifact; three bin names (`db-utility`, `dbutility`, `dbutil`) all point at `dist/cli/index.js`.
- `.gitignore` covers `node_modules`, `dist`, `coverage`, `.env*` (except `.env.example`), `exports`, `db-utility-migrations`, `dbutility.config.json`, `.serena`. **`db-utility-introspect` is not ignored** — the default introspection output dir shows up as untracked files after `dbutility introspect`.
- `docker-compose.yml` (manual/interactive only) brings up MSSQL/MySQL/MariaDB/Postgres on `1499/3399/3398/5499` (SA `SqlServer2022!`; roots `mysqlroot`/`mariadbroot`/`postgresroot`), each seeding `dbutility_test`. Integration tests do **not** use it — they run their own containers.
- `ContainerManager.startContainer` intentionally omits `--rm` so container logs survive a failed startup; cleanup is `docker rm -f`.
