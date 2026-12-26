const MB = 1_048_576;

function isMegabytes(sizeBytes: number): boolean {
  return Math.max(1, Math.round(sizeBytes / 1024)) >= 1024;
}

/** Formats a file size the way Finder does for small files. */
export function formatFileSize(sizeBytes: number): string {
  const kb = Math.max(1, Math.round(sizeBytes / 1024));
  return kb >= 1024 ? `${Number((kb / 1024).toFixed(1))} MB` : `${kb} KB`;
}

/** Says how much of a file is here, such as `3.8 of 6.2 MB`. */
export function formatFileProgress(receivedBytes: number, totalBytes: number | undefined): string {
  if (totalBytes === undefined || totalBytes <= 0) return formatFileSize(receivedBytes);
  const received = isMegabytes(totalBytes)
    ? (receivedBytes / MB).toFixed(1)
    : String(Math.round(receivedBytes / 1024));
  return `${received} of ${formatFileSize(totalBytes)}`;
}
