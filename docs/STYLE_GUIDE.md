# Airdust Code Style Guide

Airdust encodes its style guide in deterministic tooling instead of prose. Every rule below fails fast in `pnpm style:check` (`fmt:check`, `lint`, `style:ratchet:check`, `deadcode`, `react:doctor`) and in CI.

## Tooling Stack

- **Oxfmt (`vp fmt`)** handles formatting, `package.json` key ordering, grouped import sorting (`node:*` -> external -> `@airdust/*` -> relative -> styles), Tailwind v4 class sorting (including `cn(...)` calls), and JSDoc normalization.
- **Oxlint (`vp lint --deny-warnings`)** runs native Rust AST rules, type-aware TypeScript checks (`tsrs`), React 19 compiler/purity checks, accessibility (`jsx-a11y`), import cycle detection, and the local `airdust` plugin (`scripts/lint/airdustPlugin.ts`).
- **Effect Language Service (`effect-tsgo`)** enforces ~80 Effect-TS safety and idiom diagnostics (`tsconfig.effect.json`).
- **Structural Ratchet (`scripts/lint/ratchet.json`, `scripts/styleRatchet.ts`)** enforces strict file/function size, complexity, nesting, and single-component budgets across all code from day one.
- **Knip (`pnpm deadcode`)** catches unused files, unused exports, unused types, and unused dependencies.
- **React Doctor (`pnpm react:doctor`, `doctor.config.json`)** audits `apps/web` for React bugs, effect/state anti-patterns, accessibility issues, and performance pitfalls.

## Directory Layout & Naming

Place code by layer ownership and follow directory casing (enforced by `airdust/file-naming-convention`, `airdust/no-generic-filenames`, and `eslint/no-restricted-imports`):

| Path                                              | Owns                                                              | Naming                            | Forbidden                                   |
| ------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------- | ------------------------------------------- |
| `packages/contracts/src/`                         | Wire schemas & RPC contracts only                                 | `camelCase.ts`                    | `node:*`, `effect/Effect`, `@airdust/*`     |
| `packages/shared/src/`                            | Runtime-pure helpers, explicit subpath exports                    | `camelCase.ts`                    | `node:*`, barrel `index.ts`                 |
| `packages/client-runtime/src/`                    | Shared client socket/WS transport & state helpers                 | `camelCase.ts`                    | `node:*`, barrel `index.ts`, daemon imports |
| `apps/daemon/src/store/` and `store/` in a module | Single WAL SQLite store (`StoreDb`)                               | `PascalCase.ts` / `camelCase.ts`  | Leaking raw DB handle to `localAccess/`     |
| `apps/daemon/src/modules/agents/localAccess/`     | ScopeGuard, MAC tokens, handles, CLI/MCP handlers                 | `PascalCase.ts` / `camelCase.ts`  | `node:sqlite`, unscoped `StoreDb`           |
| `apps/daemon/src/modules/<app>/`                  | One app, reached through its `<app>Module.ts`                     | `PascalCase.ts` / `camelCase.ts`  | Use from outside (`no-app-internals`)       |
| `apps/daemon/src/formats/`                        | Readers for file formats that several apps use                    | `camelCase.ts`                    | Imports from an app's folder                |
| `apps/web/src/modules/`, `window/`, `workspace/`  | Views and their hooks, by subject (1 exported component per file) | `PascalCase.tsx` / `camelCase.ts` | `node:*`, daemon imports, raw colors        |
| `apps/web/src/ui/`                                | Reusable low-level UI primitives                                  | `kebab-case.tsx`                  | Feature/business state                      |
| `apps/web/src/ui/behaviour/`                      | Hooks any module uses: focus, scroll, motion, clock               | `camelCase.ts`                    | Generic `utils.ts` / `helpers.ts`           |
| `apps/desktop/src/`                               | Thin Electron shell, preload, IPC, updates                        | `camelCase.ts` / `PascalCase.ts`  | Renderer UI logic                           |

Never create generic junk-drawer modules (`utils.ts`, `helpers.ts`, `misc.ts`, `common.ts`, `shared.ts`). Name every module after its domain responsibility (`accountKey.ts`, `scopeGuard.ts`, `inboxFeed.ts`).

## Structural Budgets

| Metric                               | Universal Limit                                  | Enforced By                       |
| ------------------------------------ | ------------------------------------------------ | --------------------------------- |
| Logical lines per file               | `<= 300` (`<= 600` for `*.test.{ts,tsx}`)        | `airdust/max-file-lines`          |
| Logical lines per function           | `<= 60` (`<= 100` for PascalCase TSX components) | `airdust/max-function-lines`      |
| Cyclomatic complexity                | `<= 12` (`<= 15` for PascalCase TSX components)  | `airdust/max-function-complexity` |
| Control-flow nesting depth           | `<= 4`                                           | `airdust/max-nesting-depth`       |
| Parameters per function              | `<= 4` (use a named options object beyond 4)     | `eslint/max-params`               |
| Value imports per module             | `<= 15` (`ignoreTypeImports: true`)              | `import/max-dependencies`         |
| Exported components per feature file | `<= 1` (all but `ui/` in `apps/web/src/`)        | `airdust/max-exported-components` |

## Code Quality Rules

- **No unsafe type escapes:** `typescript/no-explicit-any`, `airdust/no-double-type-assertion` (`as unknown as`), and strict `typescript/ban-ts-comment`. Decode untrusted input with `effect/Schema`.
- **Canonical Node built-ins:** `airdust/namespace-node-imports` enforces `import * as NodeFS from "node:fs"` (and matching `Node*` aliases) for all Node built-ins except `node:sqlite`.
- **Hoisted Effect codecs:** `airdust/no-inline-schema-compile` forbids rebuilding `Schema.decode*` / `Schema.encode*` inside function bodies.
- **Comments:** No inline, standalone `//`, or non-JSDoc block comments (`eslint/no-inline-comments`, `scripts/repoInvariants.test.ts`). Use concise `/** ... */` JSDoc on critical exported APIs only.
- **No circular dependencies or hidden barrels:** `import/no-cycle`, `oxc/no-barrel-file` (only `packages/contracts/src/index.ts` is permitted as a root package entry).
