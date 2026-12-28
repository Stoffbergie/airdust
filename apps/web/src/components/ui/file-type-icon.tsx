import {
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  HardDrive,
} from "lucide-react";
import type { ComponentType } from "react";

const PAGES = new Map<string, { readonly color: string; readonly letter: string }>([
  ["pdf", { color: "var(--file-pdf)", letter: "PDF" }],
  ["doc", { color: "var(--file-word)", letter: "W" }],
  ["docx", { color: "var(--file-word)", letter: "W" }],
  ["csv", { color: "var(--file-sheet)", letter: "CSV" }],
  ["xls", { color: "var(--file-sheet)", letter: "X" }],
  ["xlsx", { color: "var(--file-sheet)", letter: "X" }],
  ["ppt", { color: "var(--file-slides)", letter: "P" }],
  ["pptx", { color: "var(--file-slides)", letter: "P" }],
]);

type Outline = ComponentType<{ readonly size: number; readonly strokeWidth: number }>;

const OUTLINES: ReadonlyArray<readonly [RegExp, Outline]> = [
  [/^(?:dmg|iso|pkg)$/, HardDrive],
  [/^(?:zip|gz|tar|tgz|rar|7z)$/, FileArchive],
  [/^(?:png|jpe?g|gif|webp|avif|heic|svg|tiff?)$/, FileImage],
  [/^(?:mp4|mov|m4v|webm|mkv)$/, FileVideo],
  [/^(?:mp3|m4a|wav|aac|ogg|flac)$/, FileAudio],
  [/^(?:txt|md|log|json|rtf|html?)$/, FileText],
];

/** Shows what kind of file something is, by its name. */
export function FileTypeIcon({
  name,
  size = 20,
}: {
  readonly name: string;
  readonly size?: number;
}) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const page = PAGES.get(extension);
  if (page !== undefined) {
    return (
      <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
        <path d="M5 1h7l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Z" fill={page.color} />
        <path d="M12 1l5 5h-4a1 1 0 0 1-1-1Z" fill="var(--file-letter)" fillOpacity=".45" />
        <text
          x="10"
          y="15"
          textAnchor="middle"
          fill="var(--file-letter)"
          fontSize={page.letter.length > 1 ? 5.5 : 8.5}
          fontWeight="700"
        >
          {page.letter}
        </text>
      </svg>
    );
  }
  const Icon: Outline = OUTLINES.find(([pattern]) => pattern.test(extension))?.[1] ?? File;
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 justify-center text-ink-muted"
      style={{ width: size }}
    >
      <Icon size={size - 1} strokeWidth={1.6} />
    </span>
  );
}
