export interface JsonPayloadInfo {
  readonly formatted: string;
  readonly isMinified: boolean;
  readonly summary: string;
}

export interface TabularPayload {
  readonly delimiter: "tsv" | "csv";
  readonly headers: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
}

export type MermaidNodeShape = "rect" | "round" | "diamond" | "pill";

export interface MermaidFlowNode {
  readonly id: string;
  readonly label: string;
  readonly shape: MermaidNodeShape;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MermaidFlowEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string | null;
  readonly dashed: boolean;
  readonly thick: boolean;
}

export interface MermaidFlowchartDiagram {
  readonly kind: "flowchart";
  readonly direction: "TD" | "LR";
  readonly width: number;
  readonly height: number;
  readonly nodes: ReadonlyArray<MermaidFlowNode>;
  readonly edges: ReadonlyArray<MermaidFlowEdge>;
}

export interface MermaidSequenceParticipant {
  readonly id: string;
  readonly label: string;
  readonly x: number;
}

export interface MermaidSequenceMessage {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly dashed: boolean;
  readonly y: number;
}

export interface MermaidSequenceDiagram {
  readonly kind: "sequence";
  readonly width: number;
  readonly height: number;
  readonly participants: ReadonlyArray<MermaidSequenceParticipant>;
  readonly messages: ReadonlyArray<MermaidSequenceMessage>;
}

export type MermaidDiagram = MermaidFlowchartDiagram | MermaidSequenceDiagram;

const MAX_JSON_BYTES = 100_000;
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLS = 20;
const MAX_FLOW_NODES = 40;
const MAX_FLOW_EDGES = 60;
const MAX_SEQ_PARTICIPANTS = 12;
const MAX_SEQ_MESSAGES = 40;

/** Detects and pretty-prints valid JSON code blocks or minified JSON payloads. */
export function analyzeJsonPayload(
  code: string,
  language: string | null | undefined,
): JsonPayloadInfo | null {
  if (code.length === 0 || code.length > MAX_JSON_BYTES) return null;
  const trimmed = code.trim();
  const lowerLang = (language ?? "").trim().toLowerCase();
  const isJsonLang = lowerLang === "json" || lowerLang === "jsonc";
  const looksLikeJson =
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"));
  if (!isJsonLang && !looksLikeJson) return null;
  if (/\b\d{16,}\b/.test(trimmed)) return null;

  let parsed: unknown;
  let formatted: string;
  try {
    parsed = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== "object") return null;
    formatted = JSON.stringify(parsed, null, 2);
  } catch {
    return null;
  }
  let summary: string;
  if (Array.isArray(parsed)) {
    summary = parsed.length === 1 ? "1 item" : `${parsed.length} items`;
  } else {
    const count = Object.keys(parsed as Record<string, unknown>).length;
    summary = count === 1 ? "1 key" : `${count} keys`;
  }
  const singleLine = !trimmed.includes("\n");
  const isMinified = singleLine && trimmed.length > 60;
  return { formatted, isMinified, summary };
}

function parseDelimitedRecords(source: string, sep: string): Array<Array<string>> | null {
  const records: Array<Array<string>> = [];
  let row: Array<string> = [];
  let current = "";
  let inQuotes = false;
  let fieldStarted = false;
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          current += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        while (i < source.length && source[i] === " ") i += 1;
        if (i < source.length && source[i] !== sep && source[i] !== "\n") {
          return null;
        }
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && !fieldStarted && current.trim().length === 0) {
      inQuotes = true;
      fieldStarted = true;
      current = "";
      i += 1;
      continue;
    }
    if (ch === sep) {
      row.push(current.trim());
      current = "";
      fieldStarted = false;
      i += 1;
      continue;
    }
    if (ch === "\n") {
      row.push(current.trim());
      if (row.some((cell) => cell.length > 0)) {
        records.push(row);
        if (records.length > MAX_TABLE_ROWS) return null;
      }
      row = [];
      current = "";
      fieldStarted = false;
      i += 1;
      continue;
    }
    if (ch !== " " || fieldStarted) {
      fieldStarted = true;
    }
    current += ch;
    i += 1;
  }

  if (inQuotes) return null;
  if (row.length > 0 || current.trim().length > 0) {
    row.push(current.trim());
    if (row.some((cell) => cell.length > 0)) {
      records.push(row);
      if (records.length > MAX_TABLE_ROWS) return null;
    }
  }
  return records;
}

/** Parses CSV or TSV text into headers and rows with strict consistency bounds. */
export function parseTabularPayload(
  rawText: string,
  language?: string | null | undefined,
  options?: { readonly strictAutoDetect?: boolean },
): TabularPayload | null {
  const normalized = rawText.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
  if (normalized.length === 0) return null;

  const lowerLang = (language ?? "").trim().toLowerCase();
  const strict = options?.strictAutoDetect ?? false;
  const firstBreak = normalized.indexOf("\n");
  const firstLine = firstBreak >= 0 ? normalized.slice(0, firstBreak) : normalized;

  let delimiter: "tsv" | "csv" | null = null;
  if (lowerLang === "tsv" || lowerLang === "tab") delimiter = "tsv";
  else if (lowerLang === "csv") delimiter = "csv";
  else if (firstLine.includes("\t")) delimiter = "tsv";
  else if (firstLine.includes(",")) delimiter = "csv";
  if (delimiter === null) return null;

  const sep = delimiter === "tsv" ? "\t" : ",";
  const parsedRows = parseDelimitedRecords(normalized, sep);
  if (parsedRows === null || parsedRows.length < 2 || parsedRows.length > MAX_TABLE_ROWS) {
    return null;
  }
  const colCount = parsedRows[0]!.length;
  if (colCount < 2 || colCount > MAX_TABLE_COLS) return null;
  if (strict && delimiter === "csv" && lowerLang !== "csv" && colCount < 3) {
    return null;
  }

  for (const row of parsedRows) {
    if (row.length !== colCount) return null;
  }

  const headers = parsedRows[0]!;
  if (headers.every((cell) => cell.length === 0)) return null;

  return {
    delimiter,
    headers,
    rows: parsedRows.slice(1),
  };
}

function unquoteMermaidLabel(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseNodeToken(
  rawToken: string,
  role: "from" | "to" | "standalone" = "standalone",
): {
  readonly id: string;
  readonly label: string | null;
  readonly shape: MermaidNodeShape;
} | null {
  const token = rawToken.trim();
  if (token.length === 0) return null;
  if (token === "[*]") {
    return role === "to"
      ? { id: "__end__", label: "End", shape: "pill" }
      : { id: "__start__", label: "Start", shape: "pill" };
  }

  let idEnd = 0;
  while (idEnd < token.length) {
    const ch = token[idEnd]!;
    const ok =
      (ch >= "a" && ch <= "z") ||
      (ch >= "A" && ch <= "Z") ||
      (ch >= "0" && ch <= "9") ||
      ch === "_" ||
      ch === "-";
    if (!ok) break;
    idEnd += 1;
  }
  if (idEnd === 0) return null;
  const id = token.slice(0, idEnd);
  const rest = token.slice(idEnd).trim();
  if (rest.length === 0) {
    return { id, label: null, shape: "rect" };
  }
  if (rest.startsWith("[(") && rest.endsWith(")]")) {
    return { id, label: unquoteMermaidLabel(rest.slice(2, -2)), shape: "round" };
  }
  if (rest.startsWith("([") && rest.endsWith("])")) {
    return { id, label: unquoteMermaidLabel(rest.slice(2, -2)), shape: "pill" };
  }
  if (rest.startsWith("((") && rest.endsWith("))")) {
    return { id, label: unquoteMermaidLabel(rest.slice(2, -2)), shape: "pill" };
  }
  if (rest.startsWith("[") && rest.endsWith("]")) {
    return { id, label: unquoteMermaidLabel(rest.slice(1, -1)), shape: "rect" };
  }
  if (rest.startsWith("(") && rest.endsWith(")")) {
    return { id, label: unquoteMermaidLabel(rest.slice(1, -1)), shape: "round" };
  }
  if (rest.startsWith("{") && rest.endsWith("}")) {
    return { id, label: unquoteMermaidLabel(rest.slice(1, -1)), shape: "diamond" };
  }
  return null;
}

interface ParsedFlowSegment {
  readonly left: string;
  readonly right: string;
  readonly label: string | null;
  readonly dashed: boolean;
  readonly thick: boolean;
}

function splitColonLabel(raw: string): { readonly token: string; readonly label: string | null } {
  let bracketDepth = 0;
  let inQuotes = false;
  for (let idx = 0; idx < raw.length; idx += 1) {
    const ch = raw[idx]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === "[" || ch === "(" || ch === "{") bracketDepth += 1;
    else if (ch === "]" || ch === ")" || ch === "}") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ":" && bracketDepth === 0) {
      const token = raw.slice(0, idx).trim();
      const label = unquoteMermaidLabel(raw.slice(idx + 1));
      if (token.length > 0 && label.length > 0) {
        return { token, label };
      }
      break;
    }
  }
  return { token: raw, label: null };
}

function findNextArrow(
  line: string,
  start: number,
): {
  readonly index: number;
  readonly length: number;
  readonly label: string | null;
  readonly dashed: boolean;
  readonly thick: boolean;
} | null {
  const arrows: ReadonlyArray<{
    readonly token: string;
    readonly dashed: boolean;
    readonly thick: boolean;
  }> = [
    { token: "-.->", dashed: true, thick: false },
    { token: "==>", dashed: false, thick: true },
    { token: "-->", dashed: false, thick: false },
    { token: "---", dashed: false, thick: false },
  ];

  let best: {
    readonly index: number;
    readonly length: number;
    readonly label: string | null;
    readonly dashed: boolean;
    readonly thick: boolean;
  } | null = null;

  for (const arrow of arrows) {
    const idx = line.indexOf(arrow.token, start);
    if (idx <= start) continue;
    if (best === null || idx < best.index) {
      best = {
        index: idx,
        length: arrow.token.length,
        label: null,
        dashed: arrow.dashed,
        thick: arrow.thick,
      };
    }
  }

  const labelArrowIdx = line.indexOf(" -- ", start);
  if (labelArrowIdx > start) {
    const endArrowIdx = line.indexOf(" --> ", labelArrowIdx + 4);
    if (endArrowIdx > labelArrowIdx + 4 && (best === null || labelArrowIdx < best.index)) {
      best = {
        index: labelArrowIdx,
        length: endArrowIdx + 5 - labelArrowIdx,
        label: unquoteMermaidLabel(line.slice(labelArrowIdx + 4, endArrowIdx)),
        dashed: false,
        thick: false,
      };
    }
  }

  return best;
}

function parseFlowEdgesOnLine(line: string): ReadonlyArray<ParsedFlowSegment> {
  const segments: Array<ParsedFlowSegment> = [];
  let cursor = 0;
  let prevToken: string | null = null;

  while (cursor < line.length) {
    const arrow = findNextArrow(line, cursor);
    if (arrow === null) break;
    const leftRaw = prevToken ?? line.slice(cursor, arrow.index).trim();
    let afterArrow = arrow.index + arrow.length;
    while (afterArrow < line.length && line[afterArrow] === " ") afterArrow += 1;

    let label = arrow.label;
    if (label === null && line[afterArrow] === "|") {
      const closePipe = line.indexOf("|", afterArrow + 1);
      if (closePipe > afterArrow + 1) {
        label = unquoteMermaidLabel(line.slice(afterArrow + 1, closePipe));
        afterArrow = closePipe + 1;
        while (afterArrow < line.length && line[afterArrow] === " ") afterArrow += 1;
      }
    }

    const nextArrow = findNextArrow(line, afterArrow);
    const rightSlice =
      nextArrow !== null
        ? line.slice(afterArrow, nextArrow.index).trim()
        : line.slice(afterArrow).trim();

    let rightToken = rightSlice;
    if (nextArrow === null && label === null) {
      const colonSplit = splitColonLabel(rightSlice);
      rightToken = colonSplit.token;
      label = colonSplit.label;
    }

    if (leftRaw.length > 0 && rightToken.length > 0) {
      segments.push({
        left: leftRaw,
        right: rightToken,
        label,
        dashed: arrow.dashed,
        thick: arrow.thick,
      });
    }

    if (nextArrow === null) break;
    prevToken = rightToken;
    cursor = afterArrow;
  }

  return segments;
}

function parseFlowchart(
  lines: ReadonlyArray<string>,
  direction: "TD" | "LR",
): MermaidFlowchartDiagram | null {
  const nodeMap = new Map<string, { label: string; shape: MermaidNodeShape; order: number }>();
  const edges: Array<MermaidFlowEdge> = [];

  const registerNode = (token: {
    readonly id: string;
    readonly label: string | null;
    readonly shape: MermaidNodeShape;
  }): boolean => {
    const existing = nodeMap.get(token.id);
    if (existing !== undefined) {
      if (token.label !== null) {
        existing.label = token.label;
        existing.shape = token.shape;
      }
      return true;
    }
    if (nodeMap.size >= MAX_FLOW_NODES) return false;
    nodeMap.set(token.id, {
      label: token.label ?? token.id,
      shape: token.shape,
      order: nodeMap.size,
    });
    return true;
  };

  for (const rawLine of lines) {
    const stripped = rawLine.trim();
    if (
      stripped.length === 0 ||
      stripped.startsWith("%%") ||
      stripped.startsWith("subgraph ") ||
      stripped === "end" ||
      stripped.startsWith("style ") ||
      stripped.startsWith("classDef ") ||
      stripped.startsWith("class ")
    ) {
      continue;
    }
    const clean = stripped.endsWith(";") ? stripped.slice(0, -1).trim() : stripped;
    const lineEdges = parseFlowEdgesOnLine(clean);
    if (lineEdges.length > 0) {
      for (const edge of lineEdges) {
        const fromNode = parseNodeToken(edge.left, "from");
        const toNode = parseNodeToken(edge.right, "to");
        if (fromNode !== null && toNode !== null) {
          if (!registerNode(fromNode) || !registerNode(toNode)) return null;
          if (edges.length >= MAX_FLOW_EDGES) return null;
          edges.push({
            from: fromNode.id,
            to: toNode.id,
            label: edge.label,
            dashed: edge.dashed,
            thick: edge.thick,
          });
        }
      }
      continue;
    }
    const standalone = parseNodeToken(clean, "standalone");
    if (standalone !== null && standalone.label !== null) {
      if (!registerNode(standalone)) return null;
    }
  }

  if (nodeMap.size === 0) return null;

  const incomingCount = new Map<string, number>();
  const outgoing = new Map<string, Array<string>>();
  for (const id of nodeMap.keys()) {
    incomingCount.set(id, 0);
    outgoing.set(id, []);
  }
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    outgoing.get(edge.from)?.push(edge.to);
    incomingCount.set(edge.to, (incomingCount.get(edge.to) ?? 0) + 1);
  }

  const rank = new Map<string, number>();
  const queue: Array<string> = [];
  for (const [id, deg] of incomingCount) {
    if (deg === 0) {
      rank.set(id, 0);
      queue.push(id);
    }
  }
  if (queue.length === 0) {
    const first = nodeMap.keys().next().value;
    if (first !== undefined) {
      rank.set(first, 0);
      queue.push(first);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head]!;
    head += 1;
    const curRank = rank.get(cur) ?? 0;
    for (const nextId of outgoing.get(cur) ?? []) {
      const prevRank = rank.get(nextId);
      const candidate = Math.min(curRank + 1, nodeMap.size);
      if (prevRank === undefined || (candidate > prevRank && candidate <= nodeMap.size)) {
        rank.set(nextId, candidate);
        if (queue.length < MAX_FLOW_NODES * 4) {
          queue.push(nextId);
        }
      }
    }
  }
  for (const id of nodeMap.keys()) {
    if (!rank.has(id)) rank.set(id, 0);
  }

  const layers = new Map<number, Array<string>>();
  for (const [id] of nodeMap) {
    const r = rank.get(id) ?? 0;
    const list = layers.get(r) ?? [];
    list.push(id);
    layers.set(r, list);
  }
  const sortedLayerKeys = Array.from(layers.keys()).sort((a, b) => a - b);

  const nodeHeight = 40;
  const padX = 24;
  const padY = 24;
  const gapMain = direction === "LR" ? 64 : 52;
  const gapCross = direction === "LR" ? 24 : 28;

  const measureWidth = (label: string) => Math.max(92, Math.min(220, label.length * 7.6 + 28));

  const nodes: Array<MermaidFlowNode> = [];
  let maxX = 0;
  let maxY = 0;

  if (direction === "TD") {
    const rowWidths = sortedLayerKeys.map((key) => {
      const ids = layers.get(key) ?? [];
      let total = 0;
      for (let i = 0; i < ids.length; i += 1) {
        total += measureWidth(nodeMap.get(ids[i]!)!.label);
        if (i > 0) total += gapCross;
      }
      return total;
    });
    const widestRow = Math.max(...rowWidths, 200);
    sortedLayerKeys.forEach((key, layerIdx) => {
      const ids = layers.get(key) ?? [];
      const rowWidth = rowWidths[layerIdx]!;
      let cursorX = padX + (widestRow - rowWidth) / 2;
      const y = padY + layerIdx * (nodeHeight + gapMain);
      for (const id of ids) {
        const meta = nodeMap.get(id)!;
        const width = measureWidth(meta.label);
        nodes.push({
          id,
          label: meta.label,
          shape: meta.shape,
          x: cursorX,
          y,
          width,
          height: nodeHeight,
        });
        maxX = Math.max(maxX, cursorX + width);
        maxY = Math.max(maxY, y + nodeHeight);
        cursorX += width + gapCross;
      }
    });
  } else {
    const colWidths = sortedLayerKeys.map((key) => {
      const ids = layers.get(key) ?? [];
      let widest = 92;
      for (const id of ids) {
        widest = Math.max(widest, measureWidth(nodeMap.get(id)!.label));
      }
      return widest;
    });
    const tallestCol = Math.max(
      ...sortedLayerKeys.map((key) => {
        const count = (layers.get(key) ?? []).length;
        return count * nodeHeight + Math.max(0, count - 1) * gapCross;
      }),
      nodeHeight,
    );
    let cursorX = padX;
    sortedLayerKeys.forEach((key, layerIdx) => {
      const ids = layers.get(key) ?? [];
      const colWidth = colWidths[layerIdx]!;
      const colHeight = ids.length * nodeHeight + Math.max(0, ids.length - 1) * gapCross;
      let cursorY = padY + (tallestCol - colHeight) / 2;
      for (const id of ids) {
        const meta = nodeMap.get(id)!;
        const width = measureWidth(meta.label);
        const x = cursorX + (colWidth - width) / 2;
        nodes.push({
          id,
          label: meta.label,
          shape: meta.shape,
          x,
          y: cursorY,
          width,
          height: nodeHeight,
        });
        maxX = Math.max(maxX, x + width);
        maxY = Math.max(maxY, cursorY + nodeHeight);
        cursorY += nodeHeight + gapCross;
      }
      cursorX += colWidth + gapMain;
    });
  }

  return {
    kind: "flowchart",
    direction,
    width: Math.ceil(maxX + padX),
    height: Math.ceil(maxY + padY),
    nodes,
    edges,
  };
}

function parseSequence(lines: ReadonlyArray<string>): MermaidSequenceDiagram | null {
  const participants = new Map<string, string>();
  const rawMessages: Array<{
    readonly from: string;
    readonly to: string;
    readonly label: string;
    readonly dashed: boolean;
  }> = [];

  const ensureParticipant = (id: string, label?: string): boolean => {
    if (participants.has(id)) {
      if (label !== undefined) participants.set(id, label);
      return true;
    }
    if (participants.size >= MAX_SEQ_PARTICIPANTS) return false;
    participants.set(id, label ?? id);
    return true;
  };

  const seqArrows: ReadonlyArray<{ readonly token: string; readonly dashed: boolean }> = [
    { token: "-->>", dashed: true },
    { token: "->>", dashed: false },
    { token: "-->", dashed: true },
    { token: "->", dashed: false },
  ];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("%%")) continue;
    if (line.startsWith("participant ") || line.startsWith("actor ")) {
      const rest = line.slice(line.indexOf(" ") + 1).trim();
      const asIdx = rest.indexOf(" as ");
      if (asIdx > 0) {
        if (!ensureParticipant(rest.slice(0, asIdx).trim(), rest.slice(asIdx + 4).trim())) {
          return null;
        }
      } else if (rest.length > 0) {
        if (!ensureParticipant(rest)) return null;
      }
      continue;
    }
    for (const arrow of seqArrows) {
      const arrowIdx = line.indexOf(arrow.token);
      if (arrowIdx <= 0) continue;
      const colonIdx = line.indexOf(":", arrowIdx + arrow.token.length);
      if (colonIdx <= arrowIdx + arrow.token.length) continue;
      const from = line.slice(0, arrowIdx).trim();
      const to = line.slice(arrowIdx + arrow.token.length, colonIdx).trim();
      const label = line.slice(colonIdx + 1).trim();
      if (from.length > 0 && to.length > 0) {
        if (rawMessages.length >= MAX_SEQ_MESSAGES) return null;
        if (!ensureParticipant(from) || !ensureParticipant(to)) return null;
        rawMessages.push({ from, to, label, dashed: arrow.dashed });
      }
      break;
    }
  }

  if (participants.size === 0 || rawMessages.length === 0) return null;

  const colGap = 156;
  const padX = 84;
  const topY = 56;
  const stepY = 44;

  const positioned: Array<MermaidSequenceParticipant> = [];
  let colIdx = 0;
  for (const [id, label] of participants) {
    positioned.push({ id, label, x: padX + colIdx * colGap });
    colIdx += 1;
  }

  const messages: Array<MermaidSequenceMessage> = rawMessages.map((msg, idx) => ({
    ...msg,
    y: topY + 24 + idx * stepY,
  }));

  const width = padX * 2 + Math.max(0, positioned.length - 1) * colGap;
  const height = topY + 36 + messages.length * stepY;

  return {
    kind: "sequence",
    width,
    height,
    participants: positioned,
    messages,
  };
}

/** Parses common Mermaid flowcharts, state diagrams, and sequence diagrams into deterministic SVG layout data. */
export function parseMermaidDiagram(code: string): MermaidDiagram | null {
  const lines = code.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
  const firstIdx = lines.findIndex((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith("%%");
  });
  if (firstIdx < 0) return null;
  const header = lines[firstIdx]!.trim();
  const body = lines.slice(firstIdx + 1);

  if (header === "sequenceDiagram") {
    return parseSequence(body);
  }
  if (header.startsWith("flowchart ") || header.startsWith("graph ")) {
    const dirToken = header.split(/\s+/)[1]?.toUpperCase() ?? "TD";
    if (dirToken !== "TD" && dirToken !== "TB" && dirToken !== "LR") return null;
    const direction: "TD" | "LR" = dirToken === "LR" ? "LR" : "TD";
    return parseFlowchart(body, direction);
  }
  if (header === "stateDiagram" || header === "stateDiagram-v2") {
    return parseFlowchart(body, "TD");
  }
  return null;
}
