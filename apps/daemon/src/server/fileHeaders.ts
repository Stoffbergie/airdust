const PDF_MIME_TYPE = "application/pdf";
const PDF_MIME_TYPES = new Set([PDF_MIME_TYPE, "application/x-pdf"]);

export function isPdfMimeType(mimeType: string): boolean {
  return PDF_MIME_TYPES.has(mimeType.toLowerCase());
}

/** What the window can show or play by itself. A drawing in text is not among them. */
const SHOWN_TYPES = /^(?:image\/(?:png|jpe?g|gif|webp|avif)|video\/[\w.-]+|audio\/[\w.-]+)$/;

export function isShownByWindow(mimeType: string): boolean {
  return SHOWN_TYPES.test(mimeType);
}

/** The PDF viewer of the browser refuses a sandboxed file. It runs no scripts of a PDF itself. */
function buildFilePolicy(isShownPdf: boolean): string {
  return isShownPdf ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; sandbox";
}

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
  const isShownPdf = isInline && isPdfMimeType(mimeType);
  const asciiFallback = filename.replace(/[^A-Za-z0-9._-]/g, "_") || "attachment";
  const encoded = encodeURIComponent(filename.toWellFormed());
  const contentType = isShownPdf ? PDF_MIME_TYPE : mimeType;
  return {
    "content-type": isInline ? contentType : "application/octet-stream",
    "content-disposition": isInline
      ? `inline; filename="${asciiFallback}"`
      : `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
    "content-security-policy": buildFilePolicy(isShownPdf),
    "x-content-type-options": "nosniff",
    "x-airdust-filename": encoded,
    "cache-control": isInline ? "private, max-age=300" : "no-store",
  };
}
