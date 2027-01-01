import { type FileKind, readFileKind } from "../../lib/fileKind.ts";
import { Icon, type IconName } from "./icon.tsx";

const OUTLINES: Partial<Record<FileKind, IconName>> = {
  picture: "image",
  video: "film",
  sound: "file-audio",
  other: "file",
};

const PAGES: Partial<Record<FileKind, { readonly color: string; readonly mark: string }>> = {
  pdf: { color: "#d93025", mark: "PDF" },
  document: { color: "#2b6cd4", mark: "W" },
  sheet: { color: "#1b7a43", mark: "X" },
  slides: { color: "#b8471f", mark: "P" },
  archive: { color: "#8f611d", mark: "ZIP" },
};

/** Shows what a file is by its name: a coloured page for documents, an outline for the rest. */
export function FileKindIcon({
  name,
  size = 18,
}: {
  readonly name: string;
  readonly size?: number;
}) {
  const kind = readFileKind(name);
  const page = PAGES[kind];
  if (page === undefined) {
    return (
      <span className="inline-flex shrink-0 justify-center" style={{ width: size }}>
        <Icon name={OUTLINES[kind] ?? "file"} />
      </span>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" className="shrink-0" aria-hidden="true">
      <path
        d="M4.5 1h6.2L15 5.3v10.2A1.5 1.5 0 0 1 13.5 17h-9A1.5 1.5 0 0 1 3 15.5v-13A1.5 1.5 0 0 1 4.5 1Z"
        fill={page.color}
      />
      <path d="M10.7 1 15 5.3h-3.3a1 1 0 0 1-1-1V1Z" fill="#ffffff" fillOpacity={0.45} />
      <text
        x="9"
        y="13.4"
        textAnchor="middle"
        fontSize={page.mark.length > 1 ? 5.2 : 8}
        fontWeight="800"
        fill="#ffffff"
      >
        {page.mark}
      </text>
    </svg>
  );
}
