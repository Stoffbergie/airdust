# Contributing

## Workflow

Use pnpm and Node 26 for project commands:

```sh
pnpm install
pnpm dev:fake
```

Before opening a PR:

```sh
pnpm fmt:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Pull Requests

Keep PRs focused and easy to review. Explain the behavior change, why it exists, and what you verified.

For UI changes, include screenshots or a short recording when the diff affects layout, rendering, or interaction.

For Electron, auth, cache, IPC, and Teams API changes, describe the blast radius.

## Project Rules

- Use pnpm, not npm or bun.
- Do not edit generated output.
- Do not commit tokens, Teams cookie data, local account IDs, or private chat content.
- Do not lower validation just to make a PR pass.
