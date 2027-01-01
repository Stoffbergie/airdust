import { type PastedElement, type PastedNode, readInlineStyle } from "./pastedHtml.ts";

const LINE_ELEMENTS = new Set(
  "BLOCKQUOTE DIV H1 H2 H3 H4 H5 H6 LI OL P PRE TABLE TR UL".split(" "),
);

/** Tells whether spaces and line breaks in an element are there to be kept, as code editors do. */
export function isCode(element: PastedElement): boolean {
  if (element.tag === "PRE") return true;
  return (
    readInlineStyle(element, "white-space").toLowerCase() === "pre" &&
    LINE_ELEMENTS.has(element.tag)
  );
}

/** Reads code with its spaces and empty lines. An element that is a line of its own ends one. */
export function readCode(root: PastedElement): string {
  let code = "";
  const endLine = () => {
    if (code !== "" && !code.endsWith("\n")) code += "\n";
  };
  const read = (node: PastedNode) => {
    if (node.kind === "text") {
      code += node.text.replaceAll("\r", "");
      return;
    }
    if (node.tag === "BR") code += "\n";
    const isLine = LINE_ELEMENTS.has(node.tag);
    if (isLine) endLine();
    node.children.forEach(read);
    if (isLine) endLine();
  };
  root.children.forEach(read);
  return code.endsWith("\n") ? code.slice(0, -1) : code;
}
