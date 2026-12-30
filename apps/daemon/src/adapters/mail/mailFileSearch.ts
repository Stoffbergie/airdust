/** What Apple Mail lists as files that nobody sent as one. */
const UNCOUNTED_FILES = ["png", "gif", "jpg", "jpeg", "heic", "webp", "p7s"];

/**
 * SQL that is true for a file of the type asked for if any. Pictures and signatures do not count by
 * themselves, as Apple Mail lists those of each mail too.
 */
export function isWantedFile(fileType: string | undefined): string {
  if (fileType !== undefined) return "name LIKE :file";
  return UNCOUNTED_FILES.map((type) => `name NOT LIKE '%.${type}'`).join(" AND ");
}

/** The parameters of `isWantedFile`. */
export function toFileParams(fileType: string | undefined): Record<string, string> {
  return fileType === undefined ? {} : { file: `%.${fileType}%` };
}
