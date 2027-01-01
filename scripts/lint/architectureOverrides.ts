import type { OxlintConfig } from "vite-plus/lint";

/** Layer boundaries, test overrides, and architectural import rules for Oxlint. */
export const ARCHITECTURE_OVERRIDES: NonNullable<OxlintConfig["overrides"]> = [
  {
    files: ["packages/contracts/src/index.ts"],
    rules: { "oxc/no-barrel-file": "off" },
  },
  {
    files: ["apps/daemon/src/bin.ts", "scripts/**/*.ts", ".agents/**/*.{js,mjs,ts}"],
    rules: { "eslint/no-console": "off" },
  },
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "eslint/no-console": "off",
      "import/max-dependencies": "off",
      "airdust/no-double-type-assertion": "off",
      "vitest/no-focused-tests": "error",
      "vitest/no-identical-title": "error",
      "vitest/no-duplicate-hooks": "error",
      "vitest/valid-expect": "error",
    },
  },
  {
    files: ["packages/contracts/src/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "effect/Effect", "@airdust/*"],
              message:
                "packages/contracts holds wire schemas and RPC definitions only; put runtime logic in packages/shared or apps/daemon.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/shared/src/**/*.ts", "packages/client-runtime/src/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "@airdust/daemon", "@airdust/desktop"],
              message:
                "packages/shared and packages/client-runtime must stay runtime-pure for both daemon and clients; keep Node APIs in apps/daemon.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/web/src/**/*.ts", "apps/web/src/**/*.tsx"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "@airdust/daemon", "**/daemon/**", "**/apps/daemon/**"],
              message:
                "apps/web is a dumb renderer; talk to apps/daemon through @airdust/contracts and @airdust/client-runtime.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/daemon/src/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "node:sqlite",
              message:
                "Keep SQLite access inside apps/daemon/src/store/ (read-only upstream readers belong inside their adapter folder).",
            },
          ],
          patterns: [
            {
              group: [
                "**/outbox/mailSendAdapter*",
                "./mailSendAdapter*",
                "**/adapters/teams/teamsSend*",
                "**/adapters/slack/slackSend*",
                "**/adapters/whatsapp/whatsappSend*",
              ],
              message:
                "Outbound send adapters may only be imported by apps/daemon/src/outbox/outboxDispatcher.ts.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/**/*.ts", "apps/**/*.tsx"],
    rules: { "airdust/no-app-internals": "error" },
  },
  {
    files: ["apps/daemon/src/localAccess/**/*.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/store/StoreDb*", "**/store/rawDb*"],
              message:
                "LocalAccess handlers must use ScopedDb via ScopeGuard and never import an unscoped database handle.",
            },
            {
              group: [
                "**/outbox/mailSendAdapter*",
                "./mailSendAdapter*",
                "**/adapters/teams/teamsSend*",
                "**/adapters/slack/slackSend*",
                "**/adapters/whatsapp/whatsappSend*",
              ],
              message:
                "Outbound send adapters may only be imported by apps/daemon/src/outbox/outboxDispatcher.ts.",
            },
          ],
          paths: [
            {
              name: "node:sqlite",
              message:
                "LocalAccess handlers must query through ScopedDb, never node:sqlite directly.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/daemon/src/outbox/outboxDispatcher.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "node:sqlite",
              message: "Outbox dispatcher must use StoreDb, never node:sqlite directly.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "apps/daemon/src/store/**/*.ts",
      "apps/daemon/src/adapters/calendar/calendarDatabases.ts",
      "apps/daemon/src/adapters/mail/envelopeReader.ts",
      "apps/daemon/src/adapters/mail/mailEnvelopeLookup.ts",
      "apps/daemon/src/adapters/mail/mailFolders.ts",
      "apps/daemon/src/adapters/mail/mailFolderEnvelope.ts",
      "apps/daemon/src/adapters/mail/mailMetadata.ts",
      "apps/daemon/src/adapters/mail/mailSearchReader.ts",
      "apps/daemon/src/adapters/mail/mailTextIndex.ts",
      "apps/daemon/src/adapters/mail/mailWordIndex.ts",
      "apps/daemon/src/adapters/mail/mailGlance.ts",
      "apps/daemon/src/adapters/mail/mailSinceLastRead.ts",
      "apps/daemon/src/adapters/mail/newestMailReader.ts",
      "apps/daemon/src/adapters/mail/sharedEnvelopeIndex.ts",
      "apps/daemon/src/adapters/teams/tokenStore.ts",
      "apps/daemon/src/adapters/slack/slackProfile.ts",
      "apps/daemon/src/adapters/notes/noteAttachments.ts",
      "apps/daemon/src/adapters/notes/noteStoreReader.ts",
      "apps/daemon/src/adapters/reminders/reminddReader.ts",
      "apps/daemon/src/adapters/whatsapp/whatsappDatabase.ts",
      "apps/daemon/src/adapters/devFixtures/**/*.ts",
    ],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/outbox/mailSendAdapter*",
                "**/adapters/teams/teamsSend*",
                "**/adapters/slack/slackSend*",
                "**/adapters/whatsapp/whatsappSend*",
              ],
              message:
                "Outbound send adapters may only be imported by apps/daemon/src/outbox/outboxDispatcher.ts.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: { "airdust/no-app-internals": "off", "eslint/no-restricted-imports": "off" },
  },
];
