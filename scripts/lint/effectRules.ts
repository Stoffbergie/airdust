import { defineRule } from "vite-plus/lint/plugins";

import type { AstNode } from "./metrics.ts";

const NODE_MODULE_ALIASES = new Map([
  ["assert/strict", "Assert"],
  ["fs/promises", "FSP"],
]);

const NODE_SEGMENT_ALIASES = new Map([
  ["fs", "FS"],
  ["os", "OS"],
  ["url", "URL"],
  ["vm", "VM"],
]);

const SCHEMA_COMPILER_METHODS = new Set([
  "is",
  "asserts",
  "decodeEffect",
  "decodeExit",
  "decodeOption",
  "decodePromise",
  "decodeResult",
  "decodeSync",
  "decodeUnknownExit",
  "decodeUnknownEffect",
  "decodeUnknownOption",
  "decodeUnknownPromise",
  "decodeUnknownResult",
  "decodeUnknownSync",
  "encodeExit",
  "encodeEffect",
  "encodeOption",
  "encodePromise",
  "encodeResult",
  "encodeSync",
  "encodeUnknownExit",
  "encodeUnknownEffect",
  "encodeUnknownOption",
  "encodeUnknownPromise",
  "encodeUnknownResult",
  "encodeUnknownSync",
]);

function toPascalCase(value: string): string {
  return value
    .split(/[_-]/u)
    .filter((segment) => segment.length > 0)
    .map((segment) => (segment[0]?.toUpperCase() ?? "") + segment.slice(1))
    .join("");
}

function expectedNamespaceAlias(source: string): string {
  const moduleName = source.slice("node:".length);
  const knownAlias = NODE_MODULE_ALIASES.get(moduleName);
  if (knownAlias !== undefined) return `Node${knownAlias}`;
  return `Node${moduleName
    .split("/")
    .map((segment) => NODE_SEGMENT_ALIASES.get(segment) ?? toPascalCase(segment))
    .join("")}`;
}

function getLiteralString(node: unknown): string | null {
  if (typeof node !== "object" || node === null) return null;
  const record = node as { readonly type?: unknown; readonly value?: unknown };
  return record.type === "Literal" && typeof record.value === "string" ? record.value : null;
}

function getIdentifierName(node: unknown): string | null {
  if (typeof node !== "object" || node === null) return null;
  const record = node as { readonly type?: unknown; readonly name?: unknown };
  return record.type === "Identifier" && typeof record.name === "string" ? record.name : null;
}

const namespaceNodeImports = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require canonical Node* namespace imports for node:* built-ins",
    },
    schema: [],
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = getLiteralString(node.source);
        if (source === null || !source.startsWith("node:") || source === "node:sqlite") return;
        const expected = expectedNamespaceAlias(source);
        const firstSpec = node.specifiers[0];
        const actual =
          node.specifiers.length === 1 && firstSpec?.type === "ImportNamespaceSpecifier"
            ? getIdentifierName(firstSpec.local)
            : null;
        if (actual === expected) return;
        context.report({
          node,
          message: `Import "${source}" as a namespace named ${expected} (for example: import * as ${expected} from "${source}").`,
        });
      },
    };
  },
});

function toAstNode(node: unknown): AstNode {
  return node as AstNode;
}

const noInlineSchemaCompile = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow immediately-invoked Schema decoder/encoder compilation inside functions",
    },
    schema: [],
  },
  create(context) {
    let functionDepth = 0;
    const enter = () => {
      functionDepth += 1;
    };
    const exit = () => {
      functionDepth -= 1;
    };

    return {
      FunctionDeclaration: enter,
      "FunctionDeclaration:exit": exit,
      FunctionExpression: enter,
      "FunctionExpression:exit": exit,
      ArrowFunctionExpression: enter,
      "ArrowFunctionExpression:exit": exit,
      CallExpression(rawNode) {
        if (functionDepth === 0) return;
        const node = toAstNode(rawNode);
        const callee = node.callee;
        if (!callee || callee.type !== "MemberExpression") return;
        if (getIdentifierName(callee.object) !== "Schema") return;
        const method = getIdentifierName(callee.property);
        if (method === null || !SCHEMA_COMPILER_METHODS.has(method)) return;
        const parent = node.parent;
        if (!parent || parent.type !== "CallExpression" || parent.callee !== node) return;
        context.report({
          node: rawNode,
          message: `Hoist Schema.${method}(...) to module scope so the compiled codec is not rebuilt on every call.`,
        });
      },
    };
  },
});

export const effectRules = {
  "namespace-node-imports": namespaceNodeImports,
  "no-inline-schema-compile": noInlineSchemaCompile,
};
