// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { defineRule, type Ranged } from "vite-plus/lint/plugins";

import { getStringLiteralValue } from "./hygieneRules.ts";
import type { AstNode } from "./metrics.ts";
import { toRepoRelative } from "./ratchetStore.ts";

const MODULES = "apps/daemon/src/modules";
/** The folders of the apps, which nothing outside them reaches into. */
const CLOSED_APPS = ["calendar", "mail", "notes", "reminders", "slack", "teams", "whatsapp"];
/** What makes the apps known, with the one file of each that it may take. */
const REGISTRATIONS: ReadonlyMap<string, (app: string) => string> = new Map([
  [`${MODULES}/registerApps.ts`, (app: string) => `${app}/${app}Module.ts`],
  [`${MODULES}/registerReaders.ts`, (app: string) => `${app}/${app}Reader.ts`],
]);
const DISPATCHER = "apps/daemon/src/modules/outbox/outboxDispatcher.ts";

interface ImportingNode extends Ranged {
  readonly source?: unknown;
}

/** Finds which closed app a path is in, if any. What an app keeps in the store is open to all. */
function findClosedApp(repoPath: string): string | undefined {
  return CLOSED_APPS.find(
    (app) =>
      repoPath.startsWith(`${MODULES}/${app}/`) && !repoPath.startsWith(`${MODULES}/${app}/store/`),
  );
}

const noAppInternals = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Keep the files of an app private to its folder" },
    schema: [],
  },
  create(context) {
    const importer = toRepoRelative(context.filename);
    const check = (node: ImportingNode) => {
      const specifier = getStringLiteralValue(node.source as AstNode | undefined);
      if (!specifier?.startsWith(".")) return;
      const imported = NodePath.posix.join(NodePath.posix.dirname(importer), specifier);
      const app = findClosedApp(imported);
      if (app === undefined || app === findClosedApp(importer)) return;
      if (imported === `${MODULES}/${REGISTRATIONS.get(importer)?.(app) ?? ""}`) return;
      context.report({
        node,
        message: `"${specifier}" is inside the ${app} app. Ask for it through modules/appModules.ts, and add it to ${app}Module.ts when it is missing there.`,
      });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
      TSImportType: check,
    };
  },
});

const sendsOnlyFromOutbox = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Let only the outbox dispatcher ask an app to send" },
    schema: [],
  },
  create(context) {
    if (toRepoRelative(context.filename) === DISPATCHER) return {};
    const check = (node: Ranged, key: unknown) => {
      const { name, value } = key as { readonly name?: unknown; readonly value?: unknown };
      if (name !== "deliver" && value !== "deliver") return;
      context.report({
        node,
        message:
          "Only modules/outbox/outboxDispatcher.ts may ask an app to send. Queue a row in the outbox instead.",
      });
    };
    return {
      MemberExpression: (node) => check(node, node.property),
      ObjectPattern: (node) => {
        for (const property of node.properties) {
          if (property.type === "Property") check(property, property.key);
        }
      },
    };
  },
});

export const appModuleRules = {
  "no-app-internals": noAppInternals,
  "sends-only-from-outbox": sendsOnlyFromOutbox,
};
