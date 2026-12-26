/**
 * Headers for a file somebody sent. Only what the caller found safe is shown in the window,
 * anything else is a download, and nothing in it can run.
 */
export function buildFileHeaders(file: {
  readonly filename: string;
  readonly mimeType: string;
  readonly isInline: boolean;
}): Record<string, string> {
  const { filename, mimeType, isInline } = file;
  const asciiFallback = filename.replace(/[^A-Za-z0-9._-]/g, "_") || "attachment";
  const encoded = encodeURIComponent(filename.toWellFormed());
  return {
    "content-type": isInline ? mimeType : "application/octet-stream",
    "content-disposition": isInline
      ? `inline; filename="${asciiFallback}"`
      : `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
    "x-airdust-filename": encoded,
    "cache-control": isInline ? "private, max-age=300" : "no-store",
  };
}
