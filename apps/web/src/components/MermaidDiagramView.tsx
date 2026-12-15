import { useId } from "react";

import type {
  MermaidDiagram,
  MermaidFlowchartDiagram,
  MermaidFlowNode,
  MermaidSequenceDiagram,
} from "@teamdust/shared/developerPayloads";

function renderFlowNodeShape(node: MermaidFlowNode): React.ReactNode {
  if (node.shape === "diamond") {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    const points = `${cx},${node.y - 4} ${node.x + node.width + 6},${cy} ${cx},${node.y + node.height + 4} ${node.x - 6},${cy}`;
    return (
      <polygon
        points={points}
        fill="var(--soft)"
        stroke="var(--hairline-strong)"
        strokeWidth={1.2}
      />
    );
  }
  let rx = 7;
  if (node.shape === "pill") rx = node.height / 2;
  else if (node.shape === "round") rx = 12;
  return (
    <rect
      x={node.x}
      y={node.y}
      width={node.width}
      height={node.height}
      rx={rx}
      fill="var(--soft)"
      stroke="var(--hairline-strong)"
      strokeWidth={1.2}
    />
  );
}

function FlowchartSvg({
  diagram,
  markerId,
}: {
  readonly diagram: MermaidFlowchartDiagram;
  readonly markerId: string;
}) {
  const byId = new Map<string, MermaidFlowNode>();
  for (const node of diagram.nodes) {
    byId.set(node.id, node);
  }

  let edgeSeq = 0;
  const edgeElements: Array<React.ReactNode> = [];
  for (const edge of diagram.edges) {
    const src = byId.get(edge.from);
    const dst = byId.get(edge.to);
    if (!src || !dst) continue;
    edgeSeq += 1;
    const key = `edge-${edge.from}-${edge.to}-${edgeSeq}`;

    let x1: number;
    let y1: number;
    let x2: number;
    let y2: number;
    if (diagram.direction === "LR") {
      x1 = src.x + src.width;
      y1 = src.y + src.height / 2;
      x2 = dst.x;
      y2 = dst.y + dst.height / 2;
    } else {
      x1 = src.x + src.width / 2;
      y1 = src.y + src.height;
      x2 = dst.x + dst.width / 2;
      y2 = dst.y;
    }
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const pathD =
      diagram.direction === "LR"
        ? `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;

    edgeElements.push(
      <g key={key}>
        <path
          d={pathD}
          fill="none"
          stroke="var(--secondary)"
          strokeWidth={edge.thick ? 2 : 1.25}
          strokeDasharray={edge.dashed ? "4 3" : undefined}
          markerEnd={`url(#${markerId})`}
        />
        {edge.label ? (
          <g>
            <rect
              x={midX - Math.max(24, edge.label.length * 3.5 + 8)}
              y={midY - 9}
              width={Math.max(48, edge.label.length * 7 + 16)}
              height={18}
              rx={5}
              fill="var(--field)"
              stroke="var(--hairline)"
              strokeWidth={1}
            />
            <text
              x={midX}
              y={midY + 3.5}
              textAnchor="middle"
              fill="var(--secondary)"
              fontSize={11}
              fontFamily="var(--font-sans)"
            >
              {edge.label}
            </text>
          </g>
        ) : null}
      </g>,
    );
  }

  return (
    <svg
      viewBox={`0 0 ${diagram.width} ${diagram.height}`}
      width={diagram.width}
      height={diagram.height}
      role="img"
      aria-label="Mermaid flowchart diagram"
      className="h-auto max-w-full"
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 1 2 L 8 5 L 1 8 z" fill="var(--secondary)" />
        </marker>
      </defs>
      {edgeElements}
      {diagram.nodes.map((node) => (
        <g key={node.id}>
          {renderFlowNodeShape(node)}
          <text
            x={node.x + node.width / 2}
            y={node.y + node.height / 2 + 4.5}
            textAnchor="middle"
            fill="var(--fg)"
            fontSize={12.5}
            fontWeight={500}
            fontFamily="var(--font-sans)"
          >
            {node.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

function SequenceSvg({
  diagram,
  markerId,
}: {
  readonly diagram: MermaidSequenceDiagram;
  readonly markerId: string;
}) {
  const xById = new Map<string, number>();
  for (const p of diagram.participants) {
    xById.set(p.id, p.x);
  }
  const lifelineTop = 48;
  const lifelineBottom = diagram.height - 16;

  let msgSeq = 0;
  const msgElements: Array<React.ReactNode> = [];
  for (const msg of diagram.messages) {
    const x1 = xById.get(msg.from);
    const x2 = xById.get(msg.to);
    if (x1 === undefined || x2 === undefined) continue;
    msgSeq += 1;
    const key = `seq-${msg.from}-${msg.to}-${msgSeq}`;
    const midX = (x1 + x2) / 2;
    const isSelf = x1 === x2;

    msgElements.push(
      <g key={key}>
        {isSelf ? (
          <path
            d={`M ${x1} ${msg.y} L ${x1 + 36} ${msg.y} L ${x1 + 36} ${msg.y + 18} L ${x1 + 4} ${msg.y + 18}`}
            fill="none"
            stroke="var(--secondary)"
            strokeWidth={1.25}
            strokeDasharray={msg.dashed ? "4 3" : undefined}
            markerEnd={`url(#${markerId})`}
          />
        ) : (
          <line
            x1={x1}
            y1={msg.y}
            x2={x2}
            y2={msg.y}
            stroke="var(--secondary)"
            strokeWidth={1.25}
            strokeDasharray={msg.dashed ? "4 3" : undefined}
            markerEnd={`url(#${markerId})`}
          />
        )}
        <text
          x={isSelf ? x1 + 44 : midX}
          y={msg.y - 6}
          textAnchor={isSelf ? "start" : "middle"}
          fill="var(--fg-body)"
          fontSize={12}
          fontFamily="var(--font-sans)"
        >
          {msg.label}
        </text>
      </g>,
    );
  }

  return (
    <svg
      viewBox={`0 0 ${diagram.width} ${diagram.height}`}
      width={diagram.width}
      height={diagram.height}
      role="img"
      aria-label="Mermaid sequence diagram"
      className="h-auto max-w-full"
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 1 2 L 8 5 L 1 8 z" fill="var(--secondary)" />
        </marker>
      </defs>
      {diagram.participants.map((p) => {
        const boxW = Math.max(88, Math.min(144, p.label.length * 7.5 + 24));
        return (
          <g key={p.id}>
            <line
              x1={p.x}
              y1={lifelineTop}
              x2={p.x}
              y2={lifelineBottom}
              stroke="var(--hairline-strong)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <rect
              x={p.x - boxW / 2}
              y={14}
              width={boxW}
              height={32}
              rx={7}
              fill="var(--soft)"
              stroke="var(--hairline-strong)"
              strokeWidth={1.2}
            />
            <text
              x={p.x}
              y={34}
              textAnchor="middle"
              fill="var(--fg)"
              fontSize={12.5}
              fontWeight={500}
              fontFamily="var(--font-sans)"
            >
              {p.label}
            </text>
          </g>
        );
      })}
      {msgElements}
    </svg>
  );
}

/**
 * Renders a parsed Mermaid flowchart or sequence diagram directly as native warm-stone SVG
 * elements.
 */
export function MermaidDiagramView({ diagram }: { readonly diagram: MermaidDiagram }) {
  const rawId = useId();
  const markerId = `mermaid-arrow-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <div data-mermaid-diagram={diagram.kind} className="overflow-x-auto px-3.5 py-3">
      {diagram.kind === "flowchart" ? (
        <FlowchartSvg diagram={diagram} markerId={markerId} />
      ) : (
        <SequenceSvg diagram={diagram} markerId={markerId} />
      )}
    </div>
  );
}
