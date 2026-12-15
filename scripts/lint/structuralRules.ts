import { defineRule } from "vite-plus/lint/plugins";

import {
  computeCyclomaticComplexity,
  computeMaxNestingDepth,
  countLogicalLines,
  isFunctionNode,
  isReactComponentLabel,
  isThinEffectWrapper,
  resolveFunctionName,
  STYLE_LIMITS,
} from "./metrics.ts";
import type { AstNode } from "./metrics.ts";
import {
  evaluateScalarRatchet,
  isTestFile,
  loadCachedRatchet,
  normalizeCeilings,
  recordObservation,
  toRepoRelative,
} from "./ratchetStore.ts";
import type { FunctionRatchetCategory } from "./ratchetStore.ts";

interface MeasuredFunction {
  readonly node: unknown;
  readonly value: number;
  readonly limit: number;
}

interface FunctionMetricRuleConfig {
  readonly category: FunctionRatchetCategory;
  readonly description: string;
  readonly unit: string;
  readonly measure: (node: AstNode, sourceLines: ReadonlyArray<string>) => number;
  readonly limitFor: (relPath: string, label: string) => number;
  readonly growHint: string;
}

function reportGroupViolations(params: {
  readonly key: string;
  readonly items: ReadonlyArray<MeasuredFunction>;
  readonly ceilings: ReadonlyArray<number>;
  readonly unit: string;
  readonly growHint: string;
  readonly programNode: unknown;
  readonly report: (node: unknown, message: string) => void;
}): void {
  const label = params.key.split("::").slice(1).join("::");
  const overLimit = params.items
    .filter((entry) => entry.value > entry.limit)
    .toSorted((a, b) => b.value - a.value);

  let reportedGrowth = false;
  for (let index = 0; index < overLimit.length; index += 1) {
    const entry = overLimit[index];
    if (!entry) continue;
    const ceiling = params.ceilings[index];
    if (ceiling === undefined) {
      reportedGrowth = true;
      params.report(
        entry.node,
        `Function "${label}" is ${entry.value} ${params.unit}, which exceeds limit ${entry.limit}. ${params.growHint}`,
      );
    } else if (entry.value > ceiling) {
      reportedGrowth = true;
      params.report(
        entry.node,
        `Function "${label}" is ${entry.value} ${params.unit}, which grew past ratcheted ceiling ${ceiling} (target <= ${entry.limit}). ${params.growHint}`,
      );
    }
  }

  if (reportedGrowth || params.ceilings.length === 0) return;

  const shrank =
    overLimit.length < params.ceilings.length ||
    params.ceilings.some((ceiling, index) => (overLimit[index]?.value ?? 0) < ceiling);
  if (!shrank) return;

  const nextSummary =
    overLimit.length === 0 ? "within limit" : overLimit.map((entry) => entry.value).join(", ");
  params.report(
    overLimit[0]?.node ?? params.programNode,
    `Function "${label}" shrank from ratcheted ceiling (${params.ceilings.join(", ")}) to (${nextSummary}) ${params.unit}. Run \`pnpm style:ratchet\` to lock in the improvement.`,
  );
}

function evaluateFileFunctionGroups(params: {
  readonly config: FunctionMetricRuleConfig;
  readonly relPath: string;
  readonly byKey: ReadonlyMap<string, ReadonlyArray<MeasuredFunction>>;
  readonly programNode: unknown;
  readonly report: (node: unknown, message: string) => void;
}): void {
  if (process.env["TEAMDUST_RATCHET_COLLECT"]) return;
  const committedMap = loadCachedRatchet()[params.config.category];
  const prefix = `${params.relPath}::`;
  const allKeys = new Set<string>(params.byKey.keys());
  for (const committedKey of Object.keys(committedMap)) {
    if (committedKey.startsWith(prefix)) allKeys.add(committedKey);
  }
  for (const key of allKeys) {
    reportGroupViolations({
      key,
      items: params.byKey.get(key) ?? [],
      ceilings: normalizeCeilings(committedMap[key]),
      unit: params.config.unit,
      growHint: params.config.growHint,
      programNode: params.programNode,
      report: params.report,
    });
  }
}

function createFunctionMetricRule(config: FunctionMetricRuleConfig) {
  return defineRule({
    meta: { type: "suggestion", docs: { description: config.description }, schema: [] },
    create(context) {
      const relPath = toRepoRelative(context.filename);
      if (isTestFile(relPath)) return {};
      const sourceLines = context.sourceCode.lines;
      const labelStack: Array<string> = [];
      const byKey = new Map<string, Array<MeasuredFunction>>();

      const enter = (rawNode: unknown): void => {
        const node = rawNode as AstNode;
        if (isThinEffectWrapper(node)) return;
        const label = resolveFunctionName(node, labelStack.at(-1) ?? null);
        labelStack.push(label);
        const value = config.measure(node, sourceLines);
        const limit = config.limitFor(relPath, label);
        const key = `${relPath}::${label}`;
        recordObservation({ category: config.category, key, value, limit });
        const bucket = byKey.get(key) ?? [];
        bucket.push({ node: rawNode, value, limit });
        byKey.set(key, bucket);
      };

      const exit = (rawNode: unknown): void => {
        if (!isThinEffectWrapper(rawNode as AstNode)) labelStack.pop();
      };

      return {
        FunctionDeclaration: enter,
        "FunctionDeclaration:exit": exit,
        FunctionExpression: enter,
        "FunctionExpression:exit": exit,
        ArrowFunctionExpression: enter,
        "ArrowFunctionExpression:exit": exit,
        "Program:exit"(programNode) {
          evaluateFileFunctionGroups({
            config,
            relPath,
            byKey,
            programNode,
            report(node, message) {
              context.report({ node: node as never, message });
            },
          });
        },
      };
    },
  });
}

const maxFileLines = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Enforce ratcheted logical line budget per source file" },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const relPath = toRepoRelative(context.filename);
        const message = evaluateScalarRatchet({
          category: "fileLines",
          key: relPath,
          value: countLogicalLines(context.sourceCode.lines),
          limit: isTestFile(relPath) ? STYLE_LIMITS.maxTestFileLines : STYLE_LIMITS.maxFileLines,
          growHint:
            "Split cohesive helpers, hooks, or subcomponents into dedicated domain modules instead of growing this file.",
          subject: `File "${relPath}"`,
          unit: "logical lines",
        });
        if (message !== null) context.report({ node, message });
      },
    };
  },
});

const maxFunctionLines = createFunctionMetricRule({
  category: "functionLines",
  description: "Enforce ratcheted logical line budget per function",
  unit: "logical lines",
  measure(node, sourceLines) {
    const startLine = node.loc?.start.line ?? 1;
    return countLogicalLines(sourceLines, startLine, node.loc?.end.line ?? startLine);
  },
  limitFor: (relPath, label) =>
    isReactComponentLabel(relPath, label)
      ? STYLE_LIMITS.maxComponentLines
      : STYLE_LIMITS.maxFunctionLines,
  growHint:
    "Extract cohesive sub-steps into smaller named functions, custom hooks, or child components.",
});

const maxFunctionComplexity = createFunctionMetricRule({
  category: "functionComplexity",
  description: "Enforce ratcheted cyclomatic complexity budget per function",
  unit: "complexity",
  measure: (node) => computeCyclomaticComplexity(node),
  limitFor: (relPath, label) =>
    isReactComponentLabel(relPath, label)
      ? STYLE_LIMITS.maxComponentComplexity
      : STYLE_LIMITS.maxFunctionComplexity,
  growHint: "Flatten branching with early returns, lookup maps, or extracted domain helpers.",
});

const maxNestingDepth = createFunctionMetricRule({
  category: "nestingDepth",
  description: "Enforce ratcheted control-flow nesting depth budget per function",
  unit: "nesting depth",
  measure: (node) => computeMaxNestingDepth(node),
  limitFor: () => STYLE_LIMITS.maxNestingDepth,
  growHint: "Flatten nested blocks with guard clauses and early returns.",
});

function isExportedComponentNode(rawDeclaration: unknown): boolean {
  if (!rawDeclaration || typeof rawDeclaration !== "object") return false;
  const declaration = rawDeclaration as AstNode;
  const isPascal = (name: string | undefined): boolean =>
    typeof name === "string" && /^[A-Z][A-Za-z0-9]*$/.test(name);
  if (declaration.type === "FunctionDeclaration") return isPascal(declaration.id?.name);
  if (declaration.type === "VariableDeclaration") {
    return (declaration.declarations ?? []).some((entry) => {
      if (!isPascal(entry.id?.name)) return false;
      const init = entry.init as AstNode | null | undefined;
      return Boolean(init && (isFunctionNode(init) || init.type === "CallExpression"));
    });
  }
  return false;
}

const maxExportedComponents = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Keep feature component files focused on a single exported component" },
    schema: [],
  },
  create(context) {
    const relPath = toRepoRelative(context.filename);
    if (
      !relPath.startsWith("apps/web/src/components/") ||
      relPath.startsWith("apps/web/src/components/ui/") ||
      !relPath.endsWith(".tsx")
    ) {
      return {};
    }

    let exportedCount = 0;
    return {
      ExportNamedDeclaration(node) {
        if (isExportedComponentNode(node.declaration)) exportedCount += 1;
      },
      "Program:exit"(node) {
        const message = evaluateScalarRatchet({
          category: "exportedComponents",
          key: relPath,
          value: exportedCount,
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

export const structuralRules = {
  "max-file-lines": maxFileLines,
  "max-function-lines": maxFunctionLines,
  "max-function-complexity": maxFunctionComplexity,
  "max-nesting-depth": maxNestingDepth,
  "max-exported-components": maxExportedComponents,
};
