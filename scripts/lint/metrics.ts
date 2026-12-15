export type RatchetEntry = number | ReadonlyArray<number>;

export interface RatchetData {
  readonly fileLines: Record<string, number>;
  readonly functionLines: Record<string, RatchetEntry>;
  readonly functionComplexity: Record<string, RatchetEntry>;
  readonly nestingDepth: Record<string, RatchetEntry>;
  readonly exportedComponents: Record<string, number>;
}

export interface AstNode {
  readonly type: string;
  readonly loc?: {
    readonly start: { readonly line: number; readonly column: number };
    readonly end: { readonly line: number; readonly column: number };
  };
  readonly id?: { readonly name?: string } | null;
  readonly key?: { readonly name?: string; readonly value?: unknown } | null;
  readonly callee?: AstNode | null;
  readonly object?: AstNode | null;
  readonly property?: AstNode | null;
  readonly body?: AstNode | ReadonlyArray<AstNode> | null;
  readonly alternate?: AstNode | null;
  readonly test?: AstNode | null;
  readonly operator?: string;
  readonly expression?: AstNode | null;
  readonly typeAnnotation?: AstNode | null;
  readonly declaration?: AstNode | null;
  readonly declarations?: ReadonlyArray<AstNode>;
  readonly arguments?: ReadonlyArray<AstNode>;
  readonly parent?: AstNode | null;
  readonly [key: string]: unknown;
}

export const STYLE_LIMITS = {
  maxFileLines: 300,
  maxTestFileLines: 600,
  maxFunctionLines: 60,
  maxComponentLines: 100,
  maxFunctionComplexity: 12,
  maxComponentComplexity: 15,
  maxNestingDepth: 4,
  maxExportedComponents: 1,
} as const;

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

const LOOP_TYPES = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

const LOGICAL_ASSIGN_OPS = new Set(["&&=", "||=", "??="]);
const NON_TRAVERSAL_KEYS = new Set([
  "parent",
  "loc",
  "range",
  "start",
  "end",
  "tokens",
  "comments",
]);

/** Returns whether an AST node represents a JS/TS function boundary. */
export function isFunctionNode(node: AstNode): boolean {
  return FUNCTION_TYPES.has(node.type);
}

/** Counts non-blank, non-comment lines across an inclusive 1-based line range. */
export function countLogicalLines(
  lines: ReadonlyArray<string>,
  startLine = 1,
  endLine = lines.length,
): number {
  let count = 0;
  let inBlockComment = false;
  const first = Math.max(1, startLine);
  const last = Math.min(lines.length, endLine);

  for (let lineNumber = first; lineNumber <= last; lineNumber += 1) {
    const trimmed = (lines[lineNumber - 1] ?? "").trim();
    if (trimmed === "") continue;

    if (inBlockComment) {
      const endIndex = trimmed.indexOf("*/");
      if (endIndex !== -1) {
        inBlockComment = false;
        const remainder = trimmed.slice(endIndex + 2).trim();
        if (remainder !== "" && !remainder.startsWith("//")) count += 1;
      }
      continue;
    }

    if (trimmed.startsWith("//")) continue;

    if (trimmed.startsWith("/*")) {
      const endIndex = trimmed.indexOf("*/", 2);
      if (endIndex === -1) {
        inBlockComment = true;
      } else {
        const remainder = trimmed.slice(endIndex + 2).trim();
        if (remainder !== "" && !remainder.startsWith("//")) count += 1;
      }
      continue;
    }

    count += 1;
  }

  return count;
}

function getChildNodes(node: AstNode): Array<AstNode> {
  const children: Array<AstNode> = [];
  for (const [key, value] of Object.entries(node)) {
    if (NON_TRAVERSAL_KEYS.has(key) || value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "object" && item !== null && "type" in item) {
          children.push(item as AstNode);
        }
      }
    } else if (typeof value === "object" && "type" in value) {
      children.push(value as AstNode);
    }
  }
  return children;
}

function complexityIncrement(node: AstNode): number {
  if (node.type === "IfStatement" || node.type === "ConditionalExpression") return 1;
  if (LOOP_TYPES.has(node.type) || node.type === "CatchClause") return 1;
  if (node.type === "SwitchCase" && node.test !== null && node.test !== undefined) return 1;
  if (node.type === "LogicalExpression") return 1;
  if (node.type === "AssignmentExpression" && LOGICAL_ASSIGN_OPS.has(node.operator ?? "")) return 1;
  return 0;
}

/** Computes cyclomatic complexity for a function without counting nested function bodies. */
export function computeCyclomaticComplexity(fnNode: AstNode): number {
  let complexity = 1;

  function visit(node: AstNode): void {
    if (node !== fnNode && isFunctionNode(node)) return;
    complexity += complexityIncrement(node);
    for (const child of getChildNodes(node)) {
      visit(child);
    }
  }

  if (fnNode.body && !Array.isArray(fnNode.body)) {
    visit(fnNode.body as AstNode);
  }
  return complexity;
}

function isDepthNode(node: AstNode): boolean {
  return (
    node.type === "IfStatement" ||
    LOOP_TYPES.has(node.type) ||
    node.type === "SwitchStatement" ||
    node.type === "TryStatement"
  );
}

/** Computes maximum control-flow nesting depth inside a function body. */
export function computeMaxNestingDepth(fnNode: AstNode): number {
  let maxDepth = 0;

  function visit(node: AstNode, depth: number): void {
    if (node !== fnNode && isFunctionNode(node)) return;

    if (node.type === "IfStatement") {
      const nextDepth = depth + 1;
      if (nextDepth > maxDepth) maxDepth = nextDepth;
      for (const [key, value] of Object.entries(node)) {
        if (NON_TRAVERSAL_KEYS.has(key) || value === null || value === undefined) continue;
        if (key === "alternate" && typeof value === "object" && "type" in value) {
          const alt = value as AstNode;
          visit(alt, alt.type === "IfStatement" ? depth : nextDepth);
          continue;
        }
        if (typeof value === "object" && "type" in value) {
          visit(value as AstNode, nextDepth);
        }
      }
      return;
    }

    const nextDepth = isDepthNode(node) ? depth + 1 : depth;
    if (nextDepth > maxDepth) maxDepth = nextDepth;
    for (const child of getChildNodes(node)) {
      visit(child, nextDepth);
    }
  }

  if (fnNode.body && !Array.isArray(fnNode.body)) {
    visit(fnNode.body as AstNode, 0);
  }
  return maxDepth;
}

function formatCalleeName(callee: AstNode | null | undefined): string | null {
  if (!callee) return null;
  if (callee.type === "Identifier" && typeof callee.name === "string") return callee.name;
  if (callee.type === "MemberExpression") {
    const obj = formatCalleeName(callee.object);
    const prop = formatCalleeName(callee.property);
    if (obj && prop) return `${obj}.${prop}`;
    return prop;
  }
  if (callee.type === "CallExpression") {
    return formatCalleeName(callee.callee);
  }
  return null;
}

function keyName(
  node: { readonly name?: string; readonly value?: unknown } | null | undefined,
): string | null {
  if (!node) return null;
  if (typeof node.name === "string") return node.name;
  if (typeof node.value === "string") return node.value;
  return null;
}

function findEnclosingClassName(node: AstNode): string | null {
  let cursor = node.parent ?? null;
  while (cursor) {
    if (
      (cursor.type === "ClassDeclaration" || cursor.type === "ClassExpression") &&
      typeof cursor.id?.name === "string"
    ) {
      return cursor.id.name;
    }
    cursor = cursor.parent ?? null;
  }
  return null;
}

function resolveAssignedName(node: AstNode): string | null {
  let cursor: AstNode | null = node.parent ?? null;
  let hops = 0;

  while (cursor && hops < 4) {
    if (cursor.type === "VariableDeclarator" && typeof cursor.id?.name === "string") {
      return cursor.id.name;
    }
    if (cursor.type === "Property" || cursor.type === "PropertyDefinition") {
      return keyName(cursor.key);
    }
    if (cursor.type === "MethodDefinition") {
      const method = keyName(cursor.key);
      if (!method) return null;
      const cls = findEnclosingClassName(cursor);
      return cls ? `${cls}.${method}` : method;
    }
    if (
      cursor.type === "CallExpression" ||
      cursor.type === "TSAsExpression" ||
      cursor.type === "TSSatisfiesExpression" ||
      cursor.type === "ArrowFunctionExpression"
    ) {
      cursor = cursor.parent ?? null;
      hops += 1;
      continue;
    }
    break;
  }
  return null;
}

/** Resolves a stable, human-readable label for a function AST node. */
export function resolveFunctionName(node: AstNode, parentLabel: string | null): string {
  if (typeof node.id?.name === "string" && node.id.name !== "") return node.id.name;

  const parent = node.parent ?? null;
  if (parent?.type === "MethodDefinition") {
    const method = keyName(parent.key);
    const cls = findEnclosingClassName(parent);
    if (method) return cls ? `${cls}.${method}` : method;
  }

  const assigned = resolveAssignedName(node);
  if (assigned) return parentLabel ? `${parentLabel}>${assigned}` : assigned;

  if (parent?.type === "CallExpression") {
    const callee = formatCalleeName(parent.callee);
    if (callee) return parentLabel ? `${parentLabel}>${callee}` : callee;
  }

  return parentLabel ? `${parentLabel}>anonymous` : "anonymous";
}

/** Returns whether an arrow directly wraps a single-function call (e.g. `() => Effect.gen(...)`). */
export function isThinEffectWrapper(node: AstNode): boolean {
  if (node.type !== "ArrowFunctionExpression") return false;
  const body = node.body;
  if (!body || Array.isArray(body)) return false;
  const bodyNode = body as AstNode;
  if (bodyNode.type !== "CallExpression") return false;
  const args = bodyNode.arguments ?? [];
  return args.length === 1 && args[0] !== undefined && isFunctionNode(args[0]);
}

/** Returns whether a function label refers to a PascalCase React component in a TSX file. */
export function isReactComponentLabel(filePath: string, label: string): boolean {
  if (!filePath.endsWith(".tsx")) return false;
  const leaf = label.split(">").at(-1) ?? label;
  return /^[A-Z][A-Za-z0-9]*$/.test(leaf);
}
