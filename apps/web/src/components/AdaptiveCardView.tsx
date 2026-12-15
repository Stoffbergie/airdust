import type { AdaptiveCardTone, MessageCard } from "@teamdust/contracts";
import { sanitizeExternalUrl, sanitizeImageUrl } from "@teamdust/shared/richMessage";
import { ExternalLinkIcon } from "lucide-react";

import { openExternalLink } from "../lib/external.ts";
import type { EnlargedImage } from "./ImageViewer.tsx";

interface AdaptiveCardViewProps {
  readonly cards: ReadonlyArray<MessageCard>;
  readonly onOpenImage: (image: EnlargedImage) => void;
}

function toneDotClass(tone: AdaptiveCardTone): string | null {
  switch (tone) {
    case "good":
      return "bg-presence-available";
    case "warning":
      return "bg-amber";
    case "attention":
      return "bg-danger";
    case "accent":
    case "default":
      return null;
  }
}

function textBlockColorClass(
  color: "default" | "accent" | "good" | "warning" | "attention" | "subtle",
  isSubtle: boolean,
): string {
  if (color === "good") return "text-presence-available";
  if (color === "warning") return "text-amber";
  if (color === "attention") return "text-danger";
  if (color === "accent") return "text-fg";
  if (color === "subtle" || isSubtle) return "text-secondary";
  return "text-fg-body";
}

function textBlockSizeClass(size: "small" | "default" | "medium" | "large"): string {
  if (size === "small") return "text-meta";
  if (size === "medium" || size === "large") return "text-ui";
  return "text-label";
}

function blockFingerprint(block: MessageCard["blocks"][number]): string {
  switch (block._tag) {
    case "Text":
      return `text:${block.text}`;
    case "Facts":
      return `facts:${block.items.map((f) => `${f.title}=${f.value}`).join("|")}`;
    case "Image":
      return `img:${block.url}:${block.alt}`;
    case "Code":
      return `code:${block.language ?? ""}:${block.code}`;
  }
}

function withUniqueKeys<T>(
  items: ReadonlyArray<T>,
  prefix: string,
  fingerprint: (item: T) => string,
): ReadonlyArray<{ readonly item: T; readonly key: string }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = `${prefix}:${fingerprint(item)}`;
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return { item, key: seen === 0 ? base : `${base}#${seen}` };
  });
}

/** Renders Teams bot Adaptive Cards and Connector Cards (GitHub, Jira, Linear, CI alerts). */
export function AdaptiveCardView({ cards, onOpenImage }: AdaptiveCardViewProps) {
  if (cards.length === 0) return null;

  return (
    <div className="mt-2.5 space-y-2.5">
      {cards.map((card) => {
        const keyedBlocks = withUniqueKeys(card.blocks, card.id, blockFingerprint);
        const keyedActions = withUniqueKeys(
          card.actions,
          `${card.id}:act`,
          (act) => `${act.title}:${act.url}`,
        );
        const toneDot = toneDotClass(card.accent);
        return (
          <div
            key={card.id}
            data-adaptive-card={card.id}
            className="max-w-xl overflow-hidden rounded-row border border-hairline-strong bg-field"
          >
            <div className="space-y-2.5 px-4 py-3">
              {card.provider !== null || card.title !== null || card.subtitle !== null ? (
                <div>
                  {card.provider !== null ? (
                    <div className="mb-1 inline-flex items-center gap-1.5 text-meta font-medium text-secondary">
                      {toneDot !== null ? (
                        <span aria-hidden="true" className={`size-1.5 rounded-full ${toneDot}`} />
                      ) : null}
                      <span>{card.provider}</span>
                    </div>
                  ) : null}
                  {card.title !== null ? (
                    <div className="flex items-center gap-1.5 select-text text-ui font-semibold text-fg">
                      {card.provider === null && toneDot !== null ? (
                        <span
                          aria-hidden="true"
                          className={`size-1.5 shrink-0 rounded-full ${toneDot}`}
                        />
                      ) : null}
                      <span>{card.title}</span>
                    </div>
                  ) : null}
                  {card.subtitle !== null ? (
                    <div className="mt-0.5 select-text text-meta text-secondary">
                      {card.subtitle}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {keyedBlocks.map(({ item: block, key: blockKey }) => {
                if (block._tag === "Text") {
                  return (
                    <p
                      key={blockKey}
                      className={`select-text whitespace-pre-wrap break-words ${textBlockSizeClass(block.size)} ${
                        block.weight === "bolder" ? "font-semibold text-fg" : ""
                      } ${textBlockColorClass(block.color, block.isSubtle)}`}
                    >
                      {block.text}
                    </p>
                  );
                }
                if (block._tag === "Facts") {
                  const keyedFacts = withUniqueKeys(
                    block.items,
                    blockKey,
                    (fact) => `${fact.title}:${fact.value}`,
                  );
                  return (
                    <dl
                      key={blockKey}
                      className="grid grid-cols-[minmax(88px,auto)_1fr] gap-x-4 gap-y-1 rounded-clip bg-faint/80 px-3 py-2 text-label"
                    >
                      {keyedFacts.map(({ item: fact, key: factKey }) => (
                        <div key={factKey} className="contents">
                          <dt className="truncate text-secondary">{fact.title}</dt>
                          <dd className="tabular select-text break-words font-medium text-fg-read">
                            {fact.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  );
                }
                if (block._tag === "Code") {
                  return (
                    <pre
                      key={blockKey}
                      className="select-text overflow-x-auto rounded-clip border border-hairline bg-faint px-3 py-2 font-mono text-code text-fg-body"
                    >
                      <code>{block.code}</code>
                    </pre>
                  );
                }
                const safeSrc = sanitizeImageUrl(block.url);
                if (safeSrc === null) return null;
                return (
                  <button
                    key={blockKey}
                    type="button"
                    onClick={() =>
                      onOpenImage({
                        src: safeSrc,
                        alt: block.alt || card.title || "Card image",
                        name: block.alt || card.title || "Card image",
                      })
                    }
                    className="block max-w-full cursor-zoom-in overflow-hidden rounded-clip border border-hairline-strong bg-soft"
                  >
                    <img
                      src={safeSrc}
                      alt={block.alt}
                      loading="lazy"
                      className="max-h-52 max-w-full object-contain"
                    />
                  </button>
                );
              })}

              {keyedActions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {keyedActions.map(({ item: action, key: actionKey }) => {
                    const safeUrl = sanitizeExternalUrl(action.url);
                    if (safeUrl === null) return null;
                    let styleClass = "border-hairline-strong bg-soft text-fg hover:bg-open";
                    if (action.style === "positive") {
                      styleClass = "border-transparent bg-fg text-ground hover:opacity-90";
                    } else if (action.style === "destructive") {
                      styleClass = "border-danger/45 bg-soft text-danger hover:bg-open";
                    }
                    return (
                      <button
                        key={actionKey}
                        type="button"
                        onClick={() => void openExternalLink(safeUrl)}
                        className={`inline-flex h-small-button items-center gap-1.5 rounded-button border px-3 text-label font-medium transition-[scale,background-color,border-color,opacity] duration-120 ease-(--ease-out-quick) active:[scale:var(--motion-press-scale)] ${styleClass}`}
                      >
                        <span>{action.title}</span>
                        <ExternalLinkIcon size={12} strokeWidth={2.2} className="opacity-75" />
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
