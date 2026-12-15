import type { MessageMention } from "@teamdust/contracts";
import { type CodeTokenKind, tokenizeCode } from "@teamdust/shared/codeHighlight";
import {
  describeSmartLink,
  parseRichMessageHtml,
  type RichNode,
} from "@teamdust/shared/richMessage";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import { openExternalLink } from "../lib/external.ts";
import type { EnlargedImage } from "./ImageViewer.tsx";

const COLLAPSE_LINE_THRESHOLD = 18;

interface RichMessageBodyProps {
  readonly contentHtml: string;
  readonly plainText: string;
  readonly mentions: ReadonlyArray<MessageMention>;
  readonly selfMri?: string | null | undefined;
  readonly compact?: boolean | undefined;
  readonly onOpenImage: (image: EnlargedImage) => void;
  readonly onHoverLink?: ((href: string | null) => void) | undefined;
}

function tokenColorClass(kind: CodeTokenKind): string {
  switch (kind) {
    case "keyword":
      return "text-code-keyword font-medium";
    case "string":
      return "text-code-string";
    case "number":
      return "text-code-number";
    case "type":
      return "text-code-type";
    case "property":
      return "text-code-property";
    case "comment":
      return "text-code-comment italic";
    case "plain":
      return "text-fg-body";
  }
}

function CodeBlock({
  code,
  language,
}: {
  readonly code: string;
  readonly language: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const lines = useMemo(() => tokenizeCode(code, language), [code, language]);
  const isLong = lines.length > COLLAPSE_LINE_THRESHOLD;
  const visibleLines = isLong && !expanded ? lines.slice(0, COLLAPSE_LINE_THRESHOLD) : lines;
  const showGutter = lines.length >= 3 && !lines.some((line) => line.lineKind !== "normal");

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  let lineNo = 0;
  const renderedLines: Array<React.ReactNode> = [];
  for (const line of visibleLines) {
    lineNo += 1;
    const lineKey = `ln-${lineNo}`;
    let rowBg = "";
    if (line.lineKind === "add") rowBg = "bg-diff-add";
    else if (line.lineKind === "del") rowBg = "bg-diff-del";
    else if (line.lineKind === "hunk") rowBg = "bg-diff-hunk";

    let tokSeq = 0;
    const renderedTokens: Array<React.ReactNode> = [];
    for (const token of line.tokens) {
      tokSeq += 1;
      renderedTokens.push(
        <span key={`${lineKey}-t-${tokSeq}`} className={tokenColorClass(token.kind)}>
          {token.text}
        </span>,
      );
    }

    renderedLines.push(
      <div key={lineKey} className={`flex px-3.5 ${rowBg}`}>
        {showGutter ? (
          <span
            aria-hidden="true"
            className="tabular mr-4 w-6 shrink-0 select-none text-right text-muted"
          >
            {lineNo}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 whitespace-pre">
          {renderedTokens.length > 0 ? renderedTokens : " "}
        </span>
      </div>,
    );
  }

  return (
    <div
      data-code-block={language ?? "code"}
      className="my-2 overflow-hidden rounded-row border border-hairline-strong bg-field"
    >
      <div className="flex items-center justify-between border-b border-hairline px-3 py-1.5 text-meta text-secondary">
        <div className="flex items-center gap-2">
          <span className="font-mono uppercase">{language ?? "code"}</span>
          {lines.length > 1 ? (
            <span className="tabular text-muted">{lines.length} lines</span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code"
          className="inline-flex items-center gap-1 rounded-clip px-1.5 py-0.5 text-meta text-secondary transition-colors hover:bg-soft hover:text-fg"
        >
          {copied ? (
            <CheckIcon size={12} strokeWidth={2.2} />
          ) : (
            <CopyIcon size={12} strokeWidth={2.2} />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="select-text overflow-x-auto py-2.5 font-mono text-code">
        <code>{renderedLines}</code>
      </pre>
      {isLong ? (
        <div className="border-t border-hairline px-3 py-1.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-meta text-secondary transition-colors hover:text-fg"
          >
            {expanded
              ? "Collapse code"
              : `Show all ${lines.length} lines (${lines.length - COLLAPSE_LINE_THRESHOLD} more)`}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function isBareUrlLink(href: string, children: ReadonlyArray<RichNode>): boolean {
  if (children.length !== 1) return false;
  const only = children[0];
  if (only?.kind !== "text") return false;
  const text = only.text.trim().replace(/\/+$/, "");
  const normalizedHref = href.trim().replace(/\/+$/, "");
  return text === normalizedHref || text.startsWith("http://") || text.startsWith("https://");
}

function renderNodes(
  nodes: ReadonlyArray<RichNode>,
  context: {
    readonly selfMri: string | null;
    readonly textClass: string;
    readonly onOpenImage: (image: EnlargedImage) => void;
    readonly onHoverLink?: ((href: string | null) => void) | undefined;
  },
  keyPrefix: string,
): React.ReactNode {
  const elements: Array<React.ReactNode> = [];
  let seq = 0;
  for (const node of nodes) {
    seq += 1;
    const key = `${keyPrefix}-${node.kind}-${seq}`;
    switch (node.kind) {
      case "text":
        elements.push(<Fragment key={key}>{node.text}</Fragment>);
        break;
      case "lineBreak":
        elements.push(<br key={key} />);
        break;
      case "horizontalRule":
        elements.push(<hr key={key} className="my-2.5 border-hairline" />);
        break;
      case "bold":
        elements.push(
          <strong key={key} className="font-semibold text-fg">
            {renderNodes(node.children, context, key)}
          </strong>,
        );
        break;
      case "italic":
        elements.push(
          <em key={key} className="italic">
            {renderNodes(node.children, context, key)}
          </em>,
        );
        break;
      case "strike":
        elements.push(
          <s key={key} className="text-secondary line-through">
            {renderNodes(node.children, context, key)}
          </s>,
        );
        break;
      case "underline":
        elements.push(
          <span key={key} className="underline underline-offset-2">
            {renderNodes(node.children, context, key)}
          </span>,
        );
        break;
      case "code":
        elements.push(
          <code
            key={key}
            className="rounded-clip bg-soft px-1.5 py-0.5 font-mono text-code text-fg"
          >
            {node.text}
          </code>,
        );
        break;
      case "codeBlock":
        elements.push(<CodeBlock key={key} code={node.code} language={node.language} />);
        break;
      case "link": {
        const smart = isBareUrlLink(node.href, node.children) ? describeSmartLink(node.href) : null;
        if (smart !== null) {
          elements.push(
            <a
              key={key}
              href={node.href}
              data-smart-link={smart.provider}
              rel="noopener noreferrer"
              onMouseEnter={() => context.onHoverLink?.(node.href)}
              onMouseLeave={() => context.onHoverLink?.(null)}
              onFocus={() => context.onHoverLink?.(node.href)}
              onBlur={() => context.onHoverLink?.(null)}
              onClick={(event) => {
                event.preventDefault();
                void openExternalLink(node.href);
              }}
              className="mx-0.5 inline-flex max-w-full items-center gap-1.5 rounded-clip border border-hairline-strong bg-soft px-2 py-px align-baseline text-label font-medium text-fg no-underline transition-colors hover:border-muted hover:bg-open"
            >
              <span className="shrink-0 text-meta font-medium text-secondary">
                {smart.provider}
              </span>
              <span className="truncate">{smart.label}</span>
              {smart.detail ? (
                <span className="shrink-0 text-meta text-secondary">{smart.detail}</span>
              ) : null}
              <ExternalLinkIcon size={12} strokeWidth={2.2} className="shrink-0 text-icon" />
            </a>,
          );
          break;
        }
        elements.push(
          <a
            key={key}
            href={node.href}
            rel="noopener noreferrer"
            onMouseEnter={() => context.onHoverLink?.(node.href)}
            onMouseLeave={() => context.onHoverLink?.(null)}
            onFocus={() => context.onHoverLink?.(node.href)}
            onBlur={() => context.onHoverLink?.(null)}
            onClick={(event) => {
              event.preventDefault();
              void openExternalLink(node.href);
            }}
            className="text-fg underline decoration-muted underline-offset-3 transition-colors hover:decoration-fg"
          >
            {renderNodes(node.children, context, key)}
          </a>,
        );
        break;
      }
      case "mention": {
        const mentionsSelf = context.selfMri !== null && node.mri === context.selfMri;
        elements.push(
          <span
            key={key}
            data-mention={node.mri ?? ""}
            className={`inline-block rounded-clip px-1.5 py-px font-medium ${
              mentionsSelf
                ? "bg-chip text-fg ring-1 ring-inset ring-hairline-strong"
                : "bg-soft text-fg"
            }`}
          >
            {node.label}
          </span>,
        );
        break;
      }
      case "image":
        elements.push(
          <span key={key} className="my-2 block">
            <button
              type="button"
              aria-label={`View image ${node.alt || "inline image"}`}
              onClick={() =>
                context.onOpenImage({
                  src: node.src,
                  alt: node.alt,
                  name: node.alt || "Inline image",
                })
              }
              className="group/img block max-w-full cursor-zoom-in overflow-hidden rounded-row border border-hairline-strong bg-soft text-left transition-colors hover:border-fg"
            >
              <img
                src={node.src}
                alt={node.alt}
                loading="lazy"
                className="max-h-64 max-w-full object-contain"
              />
            </button>
          </span>,
        );
        break;
      case "paragraph":
        elements.push(
          <p
            key={key}
            className={`mt-1.5 first:mt-1 break-words text-pretty ${context.textClass} text-fg-body`}
          >
            {renderNodes(node.children, context, key)}
          </p>,
        );
        break;
      case "heading": {
        const headingClass =
          node.level === 1
            ? "mt-2 first:mt-1 text-ui font-semibold text-fg"
            : "mt-1.5 first:mt-1 text-ui font-medium text-fg";
        elements.push(
          <div key={key} className={headingClass}>
            {renderNodes(node.children, context, key)}
          </div>,
        );
        break;
      }
      case "blockquote":
        elements.push(
          <blockquote key={key} className="my-2 border-l border-hairline-strong pl-3 text-fg-read">
            {renderNodes(node.children, context, key)}
          </blockquote>,
        );
        break;
      case "list": {
        const ListTag = node.ordered ? "ol" : "ul";
        const listStyle = node.ordered ? "list-decimal" : "list-disc";
        let itemSeq = 0;
        const listItems: Array<React.ReactNode> = [];
        for (const itemNodes of node.items) {
          itemSeq += 1;
          const itemKey = `${key}-li-${itemSeq}`;
          listItems.push(
            <li key={itemKey} className="break-words">
              {renderNodes(itemNodes, context, itemKey)}
            </li>,
          );
        }
        elements.push(
          <ListTag
            key={key}
            className={`my-1.5 space-y-1 pl-5 ${listStyle} ${context.textClass} text-fg-body`}
          >
            {listItems}
          </ListTag>,
        );
        break;
      }
      case "table": {
        let rowSeq = 0;
        const tableRows: Array<React.ReactNode> = [];
        for (const row of node.rows) {
          rowSeq += 1;
          const rowKey = `${key}-tr-${rowSeq}`;
          let cellSeq = 0;
          const cells: Array<React.ReactNode> = [];
          for (const cellNodes of row.cells) {
            cellSeq += 1;
            const cellKey = `${rowKey}-tc-${cellSeq}`;
            const CellTag = row.header ? "th" : "td";
            cells.push(
              <CellTag
                key={cellKey}
                className={`px-3 py-1.5 ${
                  row.header ? "bg-soft/60 font-semibold text-fg" : "text-fg-body"
                }`}
              >
                {renderNodes(cellNodes, context, cellKey)}
              </CellTag>,
            );
          }
          tableRows.push(
            <tr key={rowKey} className="border-b border-hairline last:border-b-0">
              {cells}
            </tr>,
          );
        }
        elements.push(
          <div
            key={key}
            className="my-2 overflow-x-auto rounded-row border border-hairline-strong bg-field"
          >
            <table className="w-full border-collapse text-left text-label">
              <tbody>{tableRows}</tbody>
            </table>
          </div>,
        );
        break;
      }
    }
  }
  return elements;
}

/** Renders sanitized Teams rich HTML into native React elements with zero dangerouslySetInnerHTML. */
export function RichMessageBody({
  contentHtml,
  plainText,
  mentions,
  selfMri = null,
  compact = false,
  onOpenImage,
  onHoverLink,
}: RichMessageBodyProps) {
  const nodes = useMemo(
    () => parseRichMessageHtml(contentHtml, { mentions, stripReplyQuote: true }),
    [contentHtml, mentions],
  );
  const textClass = compact ? "text-ui" : "text-body";

  if (nodes.length === 0) {
    if (plainText.trim().length === 0) return null;
    return (
      <p
        className={`mt-1 select-text whitespace-pre-wrap break-words text-pretty ${textClass} text-fg-body`}
      >
        {plainText}
      </p>
    );
  }

  return (
    <div className="select-text">
      {renderNodes(nodes, { selfMri, textClass, onOpenImage, onHoverLink }, "root")}
    </div>
  );
}
