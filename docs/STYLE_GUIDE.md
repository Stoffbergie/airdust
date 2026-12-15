# Teamdust Code Style Guide

Teamdust encodes its style guide in deterministic tooling instead of prose. Every rule below fails fast in `pnpm style:check` (`fmt:check`, `lint`, `style:ratchet:check`, `deadcode`, `react:doctor`) and in CI.

## Tooling Stack

- **Oxfmt (`vp fmt`)** handles formatting, `package.json` key ordering, grouped import sorting (`node:*` -> external -> `@teamdust/*` -> relative -> styles), Tailwind v4 class sorting (including `cn(...)` calls), and JSDoc normalization.
- **Oxlint (`vp lint --deny-warnings`)** runs native Rust AST rules, type-aware TypeScript checks (`tsrs`), React 19 compiler/purity checks, accessibility (`jsx-a11y`), import cycle detection, and the local `teamdust` plugin (`scripts/lint/teamdustPlugin.ts`). Warnings are promoted to errors so nothing is ignored.
- **Effect Language Service (`effect-tsgo`)** enforces ~80 Effect-TS safety and idiom diagnostics (`tsconfig.effect.json`).
- **Structural Ratchet (`scripts/lint/ratchet.json`, `scripts/styleRatchet.ts`)** enforces strict file/function size, complexity, nesting, and single-component budgets across all new code while locking legacy oversized files/functions so they can only shrink.
- **Knip (`pnpm deadcode`)** catches unused files, unused exports, unused types, and unused dependencies across the pnpm monorepo.
- **React Doctor (`pnpm react:doctor`, `doctor.config.json`)** audits `apps/web` for React-specific bugs, effect/state anti-patterns, accessibility issues, and performance pitfalls, failing CI on any new error or warning above `scripts/lint/react-doctor-baseline.json` (`pnpm react:doctor:audit` prints the full un-baselined list).

## Directory Layout & Naming

Place code by layer ownership and follow directory casing (enforced by `teamdust/file-naming-convention`, `teamdust/no-generic-filenames`, and `eslint/no-restricted-imports`):

| Path                          | Owns                                                              | Naming                                       | Forbidden                                               |
| ----------------------------- | ----------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------- |
| `packages/contracts/src/`     | Wire schemas & RPC contracts only                                 | `camelCase.ts`                               | `node:*`, `effect/Effect`, `@teamdust/*`                |
| `packages/shared/src/`        | Runtime-pure helpers (server + browser), explicit subpath exports | `camelCase.ts`                               | `node:*`, barrel `index.ts`                             |
| `apps/server/src/teams/`      | Teams API, Trouter, calling adapters behind `TeamsService`        | `PascalCase.ts` (services) or `camelCase.ts` | Leaking internals outside `teams/`                      |
| `apps/server/src/store/`      | SQLite cache (`CacheDb.ts`)                                       | `PascalCase.ts`                              | `node:sqlite` outside `store/` (except `tokenStore.ts`) |
| `apps/web/src/components/`    | Feature views (1 exported component per file)                     | `PascalCase.tsx`                             | `node:*`, server imports, raw colors                    |
| `apps/web/src/components/ui/` | Reusable low-level UI primitives                                  | `kebab-case.tsx`                             | Feature/business state                                  |
| `apps/web/src/lib/`           | Pure web helpers & custom React hooks                             | `camelCase.ts`                               | Generic `utils.ts` / `helpers.ts`                       |
| `apps/desktop/src/`           | Electron main, preload, IPC, updates                              | `camelCase.ts` / `PascalCase.ts`             | Renderer UI logic                                       |

Never create generic junk-drawer modules (`utils.ts`, `helpers.ts`, `misc.ts`, `common.ts`, `shared.ts`). Name every module after its domain responsibility (for example: `messageFormat.ts`, `drafts.ts`, `tokenStore.ts`, `cn.ts`).

## Structural Budgets & Ratchet

All new files and functions must stay within these budgets:

| Metric                               | Universal Limit                                  | Enforced By                        |
| ------------------------------------ | ------------------------------------------------ | ---------------------------------- |
| Logical lines per file               | `<= 300` (`<= 600` for `*.test.{ts,tsx}`)        | `teamdust/max-file-lines`          |
| Logical lines per function           | `<= 60` (`<= 100` for PascalCase TSX components) | `teamdust/max-function-lines`      |
| Cyclomatic complexity                | `<= 12` (`<= 15` for PascalCase TSX components)  | `teamdust/max-function-complexity` |
| Control-flow nesting depth           | `<= 4`                                           | `teamdust/max-nesting-depth`       |
| Parameters per function              | `<= 4` (use a named options object beyond 4)     | `eslint/max-params`                |
| Value imports per module             | `<= 15` (`ignoreTypeImports: true`)              | `import/max-dependencies`          |
| Exported components per feature file | `<= 1` (`apps/web/src/components/*.tsx`)         | `teamdust/max-exported-components` |

### Working With Legacy Oversized Files

Existing large files and functions are pinned at their exact current size in `scripts/lint/ratchet.json`:

- Growing a ratcheted file or function by even 1 line fails `pnpm lint`.
- Adding a new oversized function inside a ratcheted file fails immediately against the universal limit (60 lines / complexity 12).
- When you shrink a ratcheted file or function, `pnpm lint` prompts you to run `pnpm style:ratchet`, which permanently lowers the ceiling (and removes the entry once it is within the universal limit).
- `pnpm style:ratchet` refuses to raise ceilings or add new entries.

When approaching a budget, decompose by extracting a custom hook into `apps/web/src/lib/`, a focused child component into `apps/web/src/components/`, or a domain helper module beside the service.

## Code Quality Rules

- **No unsafe type escapes:** `typescript/no-explicit-any`, `teamdust/no-double-type-assertion` (`as unknown as`), and strict `typescript/ban-ts-comment` (`@ts-ignore` / `@ts-nocheck` banned; `@ts-expect-error` requires >= 10 chars reason). Decode untrusted input with `effect/Schema`.
- **Type-aware correctness:** `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/no-misused-spread`, `typescript/await-thenable`, `typescript/switch-exhaustiveness-check`, and `typescript/consistent-type-imports`.
- **Explicit control flow:** `eslint/eqeqeq`, `eslint/no-else-return`, `eslint/no-nested-ternary`, `eslint/no-unneeded-ternary`, `eslint/no-param-reassign`, `eslint/prefer-const`, `eslint/default-case-last`, `teamdust/no-todo-placeholder`, and `teamdust/no-process-exit-in-lib`.
- **No circular dependencies or hidden barrels:** `import/no-cycle`, `import/no-duplicates`, `import/no-self-import`, and `oxc/no-barrel-file` (only `packages/contracts/src/index.ts` is permitted as a package entry).
- **Comments:** No inline, standalone `//`, or non-JSDoc block comments (`eslint/no-inline-comments`, `scripts/repoInvariants.test.ts`). Use concise `/** ... */` JSDoc on exported APIs only.
- **Dead code:** Keep internal helpers un-exported. `pnpm deadcode` (Knip) rejects unused files, exports, and dependencies.

## Shared Utilities

- **`cn(...parts)` (`apps/web/src/lib/cn.ts`):** Compose conditional Tailwind classes cleanly instead of deeply nested template strings. `vp fmt` automatically sorts Tailwind classes inside `cn(...)`.
