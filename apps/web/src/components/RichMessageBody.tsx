import type { MessageMention } from "@teamdust/contracts";
import { parseRichMessageHtml, type RichNode } from "@teamdust/shared/richMessage";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import { openExternalLink } from "../lib/external.ts";
import type { EnlargedImage } from "./ImageViewer.tsx";

interface RichMessageBodyProps {
  readonly contentHtml: string;
  readonly plainText: string;
  readonly mentions: ReadonlyArray<MessageMention>;
  readonly selfMri?: string | null | undefined;
  readonly compact?: boolean | undefined;
  readonly onOpenImage: (image: EnlargedImage) => void;
}

function CodeBlock({
  code,
  language,
}: {
  readonly code: string;
  readonly language: string | null;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="my-2 overflow-hidden rounded-row border border-composer-border bg-composer">
      <div className="flex items-center justify-between border-b border-composer-divider px-3 py-1.5 text-row-meta text-secondary">
        <span className="font-mono uppercase">{language ?? "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code"
          className="inline-flex items-center gap-1 rounded-clip px-1.5 py-0.5 text-row-meta text-secondary transition-colors hover:bg-soft hover:text-fg"
        >
          {copied ? (
            <CheckIcon size={12} strokeWidth={2.2} />
          ) : (
            <CopyIcon size={12} strokeWidth={2.2} />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="select-text overflow-x-auto px-3.5 py-2.5 font-mono text-code text-fg-body">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderNodes(
  nodes: ReadonlyArray<RichNode>,
  context: {
    readonly selfMri: string | null;
    readonly textClass: string;
    readonly onOpenImage: (image: EnlargedImage) => void;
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
      case "link":
        elements.push(
          <a
            key={key}
            href={node.href}
            rel="noopener noreferrer"
            onClick={(event) => {
              event.preventDefault();
              void openExternalLink(node.href);
            }}
            className="text-accent underline decoration-accent/40 underline-offset-2 transition-colors hover:decoration-accent"
          >
            {renderNodes(node.children, context, key)}
          </a>,
        );
        break;
      case "mention": {
        const mentionsSelf = context.selfMri !== null && node.mri === context.selfMri;
        elements.push(
          <span
            key={key}
            data-mention={node.mri ?? ""}
            className={`inline-block rounded-clip px-1.5 py-px font-medium ${
              mentionsSelf
                ? "bg-soft text-fg ring-1 ring-inset ring-accent/50"
                : "bg-soft text-accent"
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
              className="group/img block max-w-full cursor-zoom-in overflow-hidden rounded-row border border-hairline-strong bg-soft text-left transition-colors hover:border-accent/60"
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
            className={`mt-1.5 first:mt-1 break-words ${context.textClass} text-fg-body`}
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
          <blockquote
            key={key}
            className="my-2 border-l-2 border-hairline-strong pl-3 text-fg-read"
          >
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
            <tr key={rowKey} className="border-b border-composer-divider last:border-b-0">
              {cells}
            </tr>,
          );
        }
        elements.push(
          <div
            key={key}
            className="my-2 overflow-x-auto rounded-row border border-composer-border bg-composer"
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
}: RichMessageBodyProps) {
  const nodes = useMemo(
    () => parseRichMessageHtml(contentHtml, { mentions, stripReplyQuote: true }),
    [contentHtml, mentions],
  );
  const textClass = compact ? "text-ui" : "text-body";

  if (nodes.length === 0) {
    if (plainText.trim().length === 0) return null;
    return (
      <p className={`mt-1 select-text whitespace-pre-wrap break-words ${textClass} text-fg-body`}>
        {plainText}
      </p>
    );
  }

  return (
    <div className="select-text">
      {renderNodes(nodes, { selfMri, textClass, onOpenImage }, "root")}
    </div>
  );
}
