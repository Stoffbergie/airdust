import { defineRule } from "vite-plus/lint/plugins";

import { isFunctionNode, STYLE_LIMITS } from "./metrics.ts";
import type { AstNode } from "./metrics.ts";
import { evaluateScalarRatchet, isTestFile, toRepoRelative } from "./ratchetStore.ts";

interface ExportSpecifierNode {
  readonly local?: { readonly name?: string };
  readonly exported?: { readonly name?: string };
}

function isPascalName(name: string | undefined): name is string {
  return typeof name === "string" && /^[A-Z][A-Za-z0-9]*$/.test(name);
}

function isComponentInit(init: AstNode | null | undefined): boolean {
  return Boolean(init && (isFunctionNode(init) || init.type === "CallExpression"));
}

function collectDeclaredComponentNames(rawDeclaration: unknown): Array<string> {
  if (!rawDeclaration || typeof rawDeclaration !== "object") return [];
  const declaration = rawDeclaration as AstNode;
  if (declaration.type === "FunctionDeclaration") {
    const name = declaration.id?.name;
    return isPascalName(name) ? [name] : [];
  }
  if (declaration.type === "VariableDeclaration") {
    const names: Array<string> = [];
    for (const entry of declaration.declarations ?? []) {
      const name = entry.id?.name;
      if (isPascalName(name) && isComponentInit(entry.init as AstNode | null | undefined)) {
        names.push(name);
      }
    }
    return names;
  }
  return [];
}

function collectDefaultComponentName(rawDeclaration: unknown): string | null {
  if (!rawDeclaration || typeof rawDeclaration !== "object") return null;
  const declaration = rawDeclaration as AstNode;
  if (declaration.type === "Identifier" && typeof declaration.name === "string") {
    return isPascalName(declaration.name) ? declaration.name : null;
  }
  if (declaration.type === "FunctionDeclaration") {
    return declaration.id?.name ?? "<default>";
  }
  return isComponentInit(declaration) ? "<default>" : null;
}

function getArrayProp(raw: unknown, prop: string): ReadonlyArray<unknown> {
  if (!raw || typeof raw !== "object") return [];
  const value = (raw as Record<string, unknown>)[prop];
  return Array.isArray(value) ? value : [];
}

export const maxExportedComponents = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Keep feature component files focused on a single exported component" },
    schema: [],
  },
  create(context) {
    const relPath = toRepoRelative(context.filename);
    if (
      isTestFile(relPath) ||
      !relPath.startsWith("apps/web/src/components/") ||
      relPath.startsWith("apps/web/src/components/ui/") ||
      !relPath.endsWith(".tsx")
    ) {
      return {};
    }

    const declaredComponents = new Set<string>();
    const exportedComponents = new Set<string>();
    return {
      Program(node) {
        for (const stmt of getArrayProp(node, "body")) {
          for (const name of collectDeclaredComponentNames(stmt)) {
            declaredComponents.add(name);
          }
        }
      },
      ExportNamedDeclaration(node) {
        for (const name of collectDeclaredComponentNames(node.declaration)) {
          exportedComponents.add(name);
        }
        for (const rawSpec of getArrayProp(node, "specifiers")) {
          const spec = rawSpec as ExportSpecifierNode;
          const localName = spec.local?.name;
          const exportedName = spec.exported?.name ?? localName;
          if (localName && declaredComponents.has(localName) && exportedName) {
            exportedComponents.add(exportedName);
          }
        }
      },
      ExportDefaultDeclaration(node) {
        const name = collectDefaultComponentName(node.declaration);
        if (name !== null) exportedComponents.add(name);
      },
      "Program:exit"(node) {
        const message = evaluateScalarRatchet({
          category: "exportedComponents",
          key: relPath,
          value: exportedComponents.size,
          limit: STYLE_LIMITS.maxExportedComponents,
          growHint:
            "Keep one exported feature component per file in apps/web/src/components/; move extra components into their own PascalCase files.",
          subject: `Component file "${relPath}"`,
          unit: "exported components",
        });
        if (message !== null) context.report({ node, message });
      },
    };
  },
});
