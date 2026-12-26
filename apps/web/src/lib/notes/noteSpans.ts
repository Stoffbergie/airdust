import type { NoteSpan } from "@airdust/contracts";

const OPENABLE_LINK_PATTERN = /^(https?|mailto):/i;
const FORMAT_TAGS = [
  ["bold", "b"],
  ["italic", "i"],
  ["underline", "u"],
  ["strike", "s"],
  ["highlight", "mark"],
] as const;

function createLinkElement(href: string): HTMLElement {
  const element = document.createElement("a");
  if (OPENABLE_LINK_PATTERN.test(href)) {
    element.href = href;
    element.target = "_blank";
    element.rel = "noopener noreferrer";
  }
  element.title = href;
  return element;
}

function createSpanNode(span: NoteSpan): Node {
  let node: Node = document.createTextNode(span.text);
  for (const [format, tag] of FORMAT_TAGS) {
    if (span[format] !== true) continue;
    const element = document.createElement(tag);
    element.append(node);
    node = element;
  }
  if (span.href === undefined) return node;
  const link = createLinkElement(span.href);
  link.append(node);
  return link;
}

/** Fills an element with styled words. An empty line keeps its height. */
export function fillWithSpans(element: HTMLElement, spans: ReadonlyArray<NoteSpan>): void {
  const endsWithBreak = spans.at(-1)?.text.endsWith("\n") ?? true;
  element.replaceChildren(
    ...spans.map(createSpanNode),
    ...(endsWithBreak ? [document.createElement("br")] : []),
  );
}
