/** What a file is, as far as its icon goes. */
export type FileKind =
  | "pdf"
  | "document"
  | "sheet"
  | "slides"
  | "archive"
  | "picture"
  | "video"
  | "sound"
  | "other";

const KIND_BY_ENDING: ReadonlyMap<string, FileKind> = new Map<string, FileKind>([
  ["pdf", "pdf"],
  ["doc", "document"],
  ["docx", "document"],
  ["pages", "document"],
  ["csv", "sheet"],
  ["numbers", "sheet"],
  ["xls", "sheet"],
  ["xlsx", "sheet"],
  ["key", "slides"],
  ["ppt", "slides"],
  ["pptx", "slides"],
  ["7z", "archive"],
  ["gz", "archive"],
  ["rar", "archive"],
  ["tar", "archive"],
  ["zip", "archive"],
  ["gif", "picture"],
  ["heic", "picture"],
  ["jpeg", "picture"],
  ["jpg", "picture"],
  ["png", "picture"],
  ["svg", "picture"],
  ["webp", "picture"],
  ["m4v", "video"],
  ["mov", "video"],
  ["mp4", "video"],
  ["webm", "video"],
  ["aac", "sound"],
  ["m4a", "sound"],
  ["mp3", "sound"],
  ["wav", "sound"],
]);

/** Tells what a file is by how its name ends. */
export function readFileKind(name: string): FileKind {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "other";
  return KIND_BY_ENDING.get(name.slice(dot + 1).toLowerCase()) ?? "other";
}
