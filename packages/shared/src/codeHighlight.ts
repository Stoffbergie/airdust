export type CodeTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "type"
  | "property";

export interface CodeToken {
  readonly kind: CodeTokenKind;
  readonly text: string;
}

export interface HighlightedCodeLine {
  readonly lineKind: "normal" | "add" | "del" | "hunk";
  readonly tokens: ReadonlyArray<CodeToken>;
}

const CODE_KEYWORDS = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "defer",
  "def",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "fn",
  "for",
  "from",
  "func",
  "function",
  "if",
  "impl",
  "import",
  "in",
  "interface",
  "is",
  "let",
  "loop",
  "match",
  "mod",
  "mut",
  "new",
  "nil",
  "none",
  "null",
  "of",
  "package",
  "priv",
  "pub",
  "raise",
  "readonly",
  "ref",
  "return",
  "self",
  "static",
  "struct",
  "super",
  "switch",
  "throw",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "use",
  "var",
  "void",
  "where",
  "while",
  "with",
  "yield",
]);

const SQL_KEYWORDS = new Set([
  "all",
  "alter",
  "and",
  "as",
  "asc",
  "begin",
  "between",
  "by",
  "case",
  "coalesce",
  "column",
  "commit",
  "conflict",
  "count",
  "create",
  "default",
  "delete",
  "desc",
  "distinct",
  "do",
  "drop",
  "else",
  "end",
  "exists",
  "from",
  "group",
  "having",
  "if",
  "in",
  "index",
  "inner",
  "insert",
  "integer",
  "into",
  "is",
  "join",
  "key",
  "left",
  "like",
  "limit",
  "match",
  "not",
  "null",
  "on",
  "or",
  "order",
  "pragma",
  "primary",
  "rollback",
  "select",
  "set",
  "table",
  "text",
  "then",
  "union",
  "unique",
  "update",
  "using",
  "values",
  "virtual",
  "when",
  "where",
]);

const SHELL_KEYWORDS = new Set([
  "cargo",
  "cd",
  "curl",
  "do",
  "done",
  "echo",
  "elif",
  "else",
  "export",
  "fi",
  "for",
  "git",
  "if",
  "in",
  "local",
  "node",
  "npm",
  "npx",
  "pnpm",
  "return",
  "set",
  "then",
  "uv",
  "vp",
  "while",
]);

function normalizeLanguage(language: string | null | undefined): string {
  const lower = (language ?? "").trim().toLowerCase();
  if (lower === "js" || lower === "jsx" || lower === "mjs" || lower === "cjs") return "ts";
  if (lower === "ts" || lower === "tsx" || lower === "typescript" || lower === "javascript") {
    return "ts";
  }
  if (lower === "rs" || lower === "rust") return "rust";
  if (lower === "py" || lower === "python") return "python";
  if (lower === "sh" || lower === "bash" || lower === "zsh" || lower === "shell") return "shell";
  if (lower === "yml" || lower === "yaml") return "yaml";
  if (lower === "patch" || lower === "diff") return "diff";
  if (lower === "sql" || lower === "sqlite" || lower === "postgres") return "sql";
  if (lower === "json" || lower === "jsonc") return "json";
  return lower;
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

const NO_SLASH_COMMENT_LANGS = new Set(["shell", "python", "yaml", "sql"]);

function looksLikeDiff(lines: ReadonlyArray<string>): boolean {
  let hasMinusHeader = false;
  let hasPlusHeader = false;
  let addLines = 0;
  let delLines = 0;
  for (const line of lines) {
    if (line.startsWith("diff --git ") || line.startsWith("@@ ")) return true;
    if (line.startsWith("--- ")) {
      hasMinusHeader = true;
      continue;
    }
    if (line.startsWith("+++ ")) {
      hasPlusHeader = true;
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      addLines += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      delLines += 1;
    }
  }
  if (hasMinusHeader && hasPlusHeader) return true;
  return addLines > 0 && delLines > 0;
}

function pushToken(tokens: Array<CodeToken>, kind: CodeTokenKind, text: string): void {
  if (text.length === 0) return;
  const last = tokens[tokens.length - 1];
  if (last !== undefined && last.kind === kind) {
    tokens[tokens.length - 1] = { kind, text: last.text + text };
    return;
  }
  tokens.push({ kind, text });
}

type MultilineQuote = "`" | '"""' | "'''" | null;

interface LineScanState {
  inBlockComment: boolean;
  multilineQuote: MultilineQuote;
}

function scanMultilineQuote(
  line: string,
  start: number,
  quote: Exclude<MultilineQuote, null>,
): { readonly end: number; readonly closed: boolean } {
  const len = line.length;
  let j = start;
  while (j < len) {
    if (line[j] === "\\" && j + 1 < len) {
      j += 2;
      continue;
    }
    if (quote.length === 1) {
      if (line[j] === quote) return { end: j + 1, closed: true };
    } else if (line.startsWith(quote, j)) {
      return { end: j + quote.length, closed: true };
    }
    j += 1;
  }
  return { end: len, closed: false };
}

function tokenizeLine(line: string, lang: string, state: LineScanState): ReadonlyArray<CodeToken> {
  const tokens: Array<CodeToken> = [];
  const len = line.length;
  let i = 0;

  if (state.inBlockComment) {
    const end = line.indexOf("*/");
    if (end < 0) {
      return [{ kind: "comment", text: line }];
    }
    pushToken(tokens, "comment", line.slice(0, end + 2));
    state.inBlockComment = false;
    i = end + 2;
  } else if (state.multilineQuote !== null) {
    const activeQuote = state.multilineQuote;
    const scanned = scanMultilineQuote(line, 0, activeQuote);
    pushToken(tokens, "string", line.slice(0, scanned.end));
    if (!scanned.closed) {
      return tokens;
    }
    state.multilineQuote = null;
    i = scanned.end;
  }

  if (i === 0 && lang === "yaml") {
    const trimmed = line.trimStart();
    const indent = len - trimmed.length;
    if (trimmed.startsWith("#")) {
      return [{ kind: "comment", text: line }];
    }
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0 && !trimmed.startsWith("- ")) {
      if (indent > 0) pushToken(tokens, "plain", line.slice(0, indent));
      pushToken(tokens, "property", trimmed.slice(0, colonIdx));
      pushToken(tokens, "plain", ":");
      i = indent + colonIdx + 1;
    }
  }

  const allowSlashComments = !NO_SLASH_COMMENT_LANGS.has(lang);

  while (i < len) {
    const ch = line[i]!;
    const next = i + 1 < len ? line[i + 1]! : "";
    const prev = i > 0 ? line[i - 1]! : "";

    if (
      (allowSlashComments && ch === "/" && next === "/" && prev !== ":") ||
      (lang === "sql" && ch === "-" && next === "-") ||
      ((lang === "python" || lang === "shell" || lang === "yaml") && ch === "#")
    ) {
      pushToken(tokens, "comment", line.slice(i));
      break;
    }

    if (allowSlashComments && ch === "/" && next === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end < 0) {
        pushToken(tokens, "comment", line.slice(i));
        state.inBlockComment = true;
        break;
      }
      pushToken(tokens, "comment", line.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    if (lang === "python" && (line.startsWith('"""', i) || line.startsWith("'''", i))) {
      const triple: '"""' | "'''" = line.startsWith('"""', i) ? '"""' : "'''";
      const scanned = scanMultilineQuote(line, i + 3, triple);
      pushToken(tokens, "string", line.slice(i, scanned.end));
      if (!scanned.closed) {
        state.multilineQuote = triple;
        break;
      }
      i = scanned.end;
      continue;
    }

    if (ch === "`" && lang !== "sql") {
      const scanned = scanMultilineQuote(line, i + 1, "`");
      pushToken(tokens, "string", line.slice(i, scanned.end));
      if (!scanned.closed) {
        state.multilineQuote = "`";
        break;
      }
      i = scanned.end;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (line[j] === "\\" && j + 1 < len) {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const literal = line.slice(i, j);
      let isJsonKey = false;
      if (lang === "json" && quote === '"') {
        let k = j;
        while (k < len && (line[k] === " " || line[k] === "\t")) k += 1;
        isJsonKey = line[k] === ":";
      }
      pushToken(tokens, isJsonKey ? "property" : "string", literal);
      i = j;
      continue;
    }

    if (lang === "shell" && ch === "-" && next !== "" && /[a-zA-Z-]/.test(next)) {
      let j = i + 1;
      while (j < len && /[a-zA-Z0-9_-]/.test(line[j]!)) j += 1;
      pushToken(tokens, "property", line.slice(i, j));
      i = j;
      continue;
    }

    if (isDigit(ch)) {
      let j = i + 1;
      while (
        j < len &&
        (isDigit(line[j]!) ||
          line[j] === "." ||
          line[j] === "_" ||
          line[j] === "x" ||
          (line[j]! >= "a" && line[j]! <= "f") ||
          (line[j]! >= "A" && line[j]! <= "F"))
      ) {
        j += 1;
      }
      pushToken(tokens, "number", line.slice(i, j));
      i = j;
      continue;
    }

    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < len && isIdentPart(line[j]!)) j += 1;
      const word = line.slice(i, j);
      const lower = word.toLowerCase();
      if (lang === "sql" && SQL_KEYWORDS.has(lower)) {
        pushToken(tokens, "keyword", word);
      } else if (lang === "shell" && SHELL_KEYWORDS.has(word)) {
        pushToken(tokens, "keyword", word);
      } else if (lang === "json" && (word === "true" || word === "false" || word === "null")) {
        pushToken(tokens, "keyword", word);
      } else if (lang !== "sql" && lang !== "json" && CODE_KEYWORDS.has(word)) {
        pushToken(tokens, "keyword", word);
      } else if (
        lang !== "sql" &&
        lang !== "shell" &&
        word.length >= 2 &&
        word[0]! >= "A" &&
        word[0]! <= "Z" &&
        /[a-z]/.test(word)
      ) {
        pushToken(tokens, "type", word);
      } else {
        pushToken(tokens, "plain", word);
      }
      i = j;
      continue;
    }

    pushToken(tokens, "plain", ch);
    i += 1;
  }

  return tokens;
}

/**
 * Single-pass linear tokenizer for syntax highlighting fenced code blocks and git diffs
 * without external dependencies or backtracking regexes.
 */
export function tokenizeCode(
  code: string,
  language: string | null | undefined,
): ReadonlyArray<HighlightedCodeLine> {
  const lines = code.split("\n");
  const normalized = normalizeLanguage(language);
  const isDiff = normalized === "diff" || (normalized === "" && looksLikeDiff(lines));

  const state: LineScanState = { inBlockComment: false, multilineQuote: null };

  return lines.map((line): HighlightedCodeLine => {
    if (isDiff) {
      if (line.startsWith("@@")) {
        return { lineKind: "hunk", tokens: [{ kind: "keyword", text: line }] };
      }
      if (line.startsWith("+") && !line.startsWith("+++")) {
        return { lineKind: "add", tokens: [{ kind: "plain", text: line }] };
      }
      if (line.startsWith("-") && !line.startsWith("---")) {
        return { lineKind: "del", tokens: [{ kind: "plain", text: line }] };
      }
      return { lineKind: "normal", tokens: [{ kind: "comment", text: line }] };
    }
    return {
      lineKind: "normal",
      tokens: tokenizeLine(line, normalized, state),
    };
  });
}
