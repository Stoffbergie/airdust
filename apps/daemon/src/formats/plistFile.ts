import { parseBuffer } from "bplist-parser";
import { type DefaultTreeAdapterMap, parseFragment } from "parse5";

type ParentNode = DefaultTreeAdapterMap["parentNode"];
type Element = DefaultTreeAdapterMap["element"];

function childElements(node: ParentNode): Array<Element> {
  return node.childNodes.filter((child) => "tagName" in child);
}

function readText(element: Element | undefined): string {
  return (element?.childNodes ?? []).map((node) => ("value" in node ? node.value : "")).join("");
}

function readValue(element: Element): unknown {
  const children = childElements(element);
  if (element.tagName === "array") return children.map(readValue);
  if (element.tagName !== "dict") return readText(element);
  const entries = children.flatMap((child, index) =>
    child.tagName === "key" ? [[readText(child), children[index + 1]] as const] : [],
  );
  return Object.fromEntries(entries.map(([key, value]) => [key, value && readValue(value)]));
}

function parseXmlPlist(xml: string): unknown {
  if (!xml.includes("</plist>")) return undefined;
  const start = xml.indexOf("<plist");
  const withClosingTags = xml.slice(start).replace(/<(\w+)\s*\/>/g, "<$1></$1>");
  const [plist] = childElements(parseFragment(withClosingTags));
  const [root] = plist === undefined ? [] : childElements(plist);
  return root && readValue(root);
}

/** Reads a macOS property list, binary or XML. Numbers, dates and switches in XML stay text. */
export function parsePlist(bytes: Buffer): unknown {
  if (bytes.toString("latin1", 0, 6) !== "bplist") return parseXmlPlist(bytes.toString("utf8"));
  const [root] = parseBuffer(bytes);
  return root;
}
