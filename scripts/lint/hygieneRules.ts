// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { defineRule } from "vite-plus/lint/plugins";

import type { AstNode } from "./metrics.ts";
import { toRepoRelative } from "./ratchetStore.ts";

const BANNED_GENERIC_STEMS = new Set([
  "utils",
  "util",
  "helpers",
  "helper",
  "misc",
  "common",
  "shared",
  "stuff",
  "temp",
  "tmp",
  "general",
  "functions",
  "methods",
]);

const PLACEHOLDER_ERROR_PATTERN = /^\s*(?:not implemented|todo\b|fixme\b|placeholder\b|stub\b)/i;

const DIRECTORY_NAMING_RULES: ReadonlyArray<{
  readonly dirPrefix: string;
  readonly extension: string;
  readonly pattern: RegExp;
  readonly description: string;
  readonly example: string;
}> = [
  {
    dirPrefix: "apps/web/src/ui/",
    extension: ".tsx",
    pattern: /^[a-z][a-z0-9-]*(?:\.test)?\.tsx$/,
    description: "kebab-case",
    example: "icon-button.tsx",
  },
  {
    dirPrefix: "apps/web/src/modules/",
    extension: ".tsx",
    pattern: /^[A-Z][A-Za-z0-9]*(?:\.test)?\.tsx$/,
    description: "PascalCase",
    example: "InboxPane.tsx",
  },
  {
    dirPrefix: "apps/web/src/modules/calls/connection/",
    extension: ".ts",
    pattern: /^[A-Za-z][A-Za-z0-9]*(?:\.test)?\.ts$/,
    description: "camelCase, or PascalCase for a class",
    example: "createPeer.ts",
  },
  {
    dirPrefix: "apps/web/src/modules/",
    extension: ".ts",
    pattern: /^[a-z][a-z0-9A-Z]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "shortcuts.ts",
  },
  {
    dirPrefix: "apps/web/src/window/",
    extension: ".ts",
    pattern: /^[a-z][a-z0-9A-Z]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "shortcuts.ts",
  },
  {
    dirPrefix: "apps/web/src/workspace/",
    extension: ".ts",
    pattern: /^[a-z][a-z0-9A-Z]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "shortcuts.ts",
  },
  {
    dirPrefix: "apps/web/src/ui/",
    extension: ".ts",
    pattern: /^[a-z][a-z0-9A-Z]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "shortcuts.ts",
  },
  {
    dirPrefix: "apps/web/src/window/",
    extension: ".tsx",
    pattern: /^[A-Z][A-Za-z0-9]*(?:\.test)?\.tsx$/,
    description: "PascalCase",
    example: "WorkspaceSidebar.tsx",
  },
  {
    dirPrefix: "apps/web/src/workspace/",
    extension: ".tsx",
    pattern: /^[A-Z][A-Za-z0-9]*(?:\.test)?\.tsx$/,
    description: "PascalCase",
    example: "WorkspaceSidebar.tsx",
  },
  {
    dirPrefix: "packages/shared/src/",
    extension: ".ts",
    pattern: /^[a-z][A-Za-z0-9]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "accountKey.ts",
  },
  {
    dirPrefix: "packages/contracts/src/",
    extension: ".ts",
    pattern: /^[a-z][A-Za-z0-9]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "accounts.ts",
  },
  {
    dirPrefix: "packages/client-runtime/src/",
    extension: ".ts",
    pattern: /^[a-z][A-Za-z0-9]*(?:\.test)?\.ts$/,
    description: "camelCase",
    example: "socketClient.ts",
  },
];

/** Where a name is checked in the folders below too. */
const DEEP_NAMING_RULES = new Set([
  "apps/web/src/modules/",
  "apps/web/src/ui/",
  "apps/web/src/modules/calls/connection/",
  "apps/web/src/window/",
  "apps/web/src/workspace/",
  "packages/shared/src/",
]);

const PROCESS_EXIT_ALLOWED_PATHS = new Set(["apps/daemon/src/bin.ts", "apps/desktop/src/main.ts"]);

function isProcessExitAllowed(relPath: string): boolean {
  if (PROCESS_EXIT_ALLOWED_PATHS.has(relPath)) return true;
  if (relPath.startsWith("scripts/") || relPath.startsWith(".agents/")) return true;
  return false;
}

export function getStringLiteralValue(node: AstNode | undefined): string | null {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") {
    const quasis = node.quasis as ReadonlyArray<{ value?: { cooked?: string } }> | undefined;
    if (quasis && quasis.length === 1) return quasis[0]?.value?.cooked ?? null;
  }
  return null;
}

const noGenericFilenames = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description: "Disallow generic junk-drawer filenames like utils.ts or helpers.ts",
    },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const relPath = toRepoRelative(context.filename);
        const base = NodePath.basename(relPath);
        const stem = base.replace(/(?:\.test)?\.[^.]+$/, "").toLowerCase();
        if (BANNED_GENERIC_STEMS.has(stem)) {
          context.report({
            node,
            message: `Avoid generic junk-drawer filename "${base}". Name the module after its domain responsibility (for example: accountKey.ts, scopeGuard.ts, inboxFeed.ts).`,
          });
        }
      },
    };
  },
});

const fileNamingConvention = defineRule({
  meta: {
    type: "layout",
    docs: {
      description: "Enforce Airdust directory-specific filename casing",
    },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const relPath = toRepoRelative(context.filename);
        for (const rule of DIRECTORY_NAMING_RULES) {
          if (!relPath.startsWith(rule.dirPrefix)) continue;
          const remainder = relPath.slice(rule.dirPrefix.length);
          const isNested = remainder.includes("/");
          if (isNested && !DEEP_NAMING_RULES.has(rule.dirPrefix)) continue;
          if (!remainder.endsWith(rule.extension)) continue;
          if (!rule.pattern.test(NodePath.basename(remainder))) {
            context.report({
              node,
              message: `File "${relPath}" must use ${rule.description} naming inside ${rule.dirPrefix} (for example: ${rule.example}).`,
            });
          }
          break;
        }
      },
    };
  },
});

function toAstNode(node: unknown): AstNode {
  return node as AstNode;
}

const noDoubleTypeAssertion = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow double type assertions like `as unknown as T`",
    },
    schema: [],
  },
  create(context) {
    return {
      TSAsExpression(node) {
        const ast = toAstNode(node);
        const inner = ast.expression;
        if (!inner || inner.type !== "TSAsExpression") return;
        const innerType = inner.typeAnnotation?.type;
        if (innerType === "TSUnknownKeyword" || innerType === "TSAnyKeyword") {
          context.report({
            node,
            message:
              'Avoid double type assertion ("as unknown as ..." / "as any as ..."). Narrow with a type guard or decode external data with an Effect Schema.',
          });
        }
      },
    };
  },
});

const noTodoPlaceholder = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow placeholder stub errors like `throw new Error('Not implemented')`",
    },
    schema: [],
  },
  create(context) {
    return {
      ThrowStatement(node) {
        const ast = toAstNode(node);
        const arg = ast.argument as AstNode | undefined;
        if (!arg || (arg.type !== "NewExpression" && arg.type !== "CallExpression")) return;
        const firstArg = arg.arguments?.[0];
        const text = getStringLiteralValue(firstArg);
        if (text !== null && PLACEHOLDER_ERROR_PATTERN.test(text)) {
          context.report({
            node,
            message: `Placeholder stub error "${text}" is forbidden. Finish the implementation or model the failure with a Schema.TaggedError.`,
          });
        }
      },
    };
  },
});

const noProcessExitInLib = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Restrict process.exit() to daemon, desktop main, and script entrypoints",
    },
    schema: [],
  },
  create(context) {
    const relPath = toRepoRelative(context.filename);
    if (isProcessExitAllowed(relPath)) return {};

    return {
      CallExpression(node) {
        const ast = toAstNode(node);
        const callee = ast.callee;
        if (
          callee?.type === "MemberExpression" &&
          callee.object?.type === "Identifier" &&
          callee.object.name === "process" &&
          callee.property?.type === "Identifier" &&
          callee.property.name === "exit"
        ) {
          context.report({
            node,
            message:
              "Do not call process.exit() outside entrypoints (bin.ts, main.ts, scripts/). Return a typed Effect error or throw instead.",
          });
        }
      },
    };
  },
});

export const hygieneRules = {
  "no-generic-filenames": noGenericFilenames,
  "file-naming-convention": fileNamingConvention,
  "no-double-type-assertion": noDoubleTypeAssertion,
  "no-todo-placeholder": noTodoPlaceholder,
  "no-process-exit-in-lib": noProcessExitInLib,
};
