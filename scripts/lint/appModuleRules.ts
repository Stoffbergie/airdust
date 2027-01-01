// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { defineRule, type Ranged } from "vite-plus/lint/plugins";

import { getStringLiteralValue } from "./hygieneRules.ts";
import type { AstNode } from "./metrics.ts";
import { toRepoRelative } from "./ratchetStore.ts";

const ADAPTERS = "apps/daemon/src/adapters";
const REGISTRATION = `${ADAPTERS}/registerApps.ts`;
/** The apps nothing outside their folder reaches into anymore. An app is added once that is so. */
const CLOSED_APPS = ["notes", "reminders"];

interface ImportingNode extends Ranged {
  readonly source?: unknown;
}

/** Finds which closed app a path is in, if any. */
function findClosedApp(repoPath: string): string | undefined {
  return CLOSED_APPS.find((app) => repoPath.startsWith(`${ADAPTERS}/${app}/`));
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
      if (importer === REGISTRATION && imported === `${ADAPTERS}/${app}/${app}Module.ts`) return;
      context.report({
        node,
        message: `"${specifier}" is inside the ${app} app. Ask for it through adapters/appModules.ts, and add it to ${app}Module.ts when it is missing there.`,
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

export const appModuleRules = { "no-app-internals": noAppInternals };
