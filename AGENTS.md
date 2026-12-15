# Teamdust

- Linux development uses `pnpm dev:fake` (`TEAMDUST_MODE=fake`); live mode requires macOS with Microsoft Teams 2 signed in.
- Before editing interface code in `apps/web`, read `docs/DESIGN.md` for Teamdust's warm-stone visual system, layout rhythm, and component patterns.
- Validate changes with `pnpm fmt:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
- PR reviews use Greptile (`greptile-apps[bot]`, check `Greptile Review`, `.greptile/config.json` with `requiredConfidenceScore: 5` enforced by the `main` ruleset). Wait for Greptile on the latest head commit, fix valid findings or reply on false positives, resolve all threads, and loop until `Greptile Review` passes before merging.

## Enforced invariants

- `packages/contracts` schema-only purity & `packages/shared` subpath exports (no barrel, no `node:*`): `vite.config.ts` oxlint overrides, `scripts/repoInvariants.test.ts`
- `node:sqlite` restricted to `apps/server/src/store/` (and read-only `tokenStore.ts`); Teams internals kept in `apps/server/src/teams/`: `vite.config.ts` oxlint overrides, `scripts/repoInvariants.test.ts`
- `apps/web` dumb client boundary (no `node:*` or server imports): `vite.config.ts` oxlint overrides
- No inline, standalone `//`, or non-JSDoc block comments: `vite.config.ts` (`eslint/no-inline-comments`), `scripts/repoInvariants.test.ts`
- Semantic tokens only, warm stone ground, WCAG AA contrast, no shortcuts outside `ShortcutsModal`, no thick accent bars/main-pane shadows/native checkboxes/scroll-key remounts, Lucide `2.2` stroke & `MARKER_ICON`: `scripts/designInvariants.test.ts`
