/** Resolves the platform default Airdust data directory without importing Node built-ins. */
export function defaultDataDir(options: {
  readonly platform: string;
  readonly homeDir: string;
  readonly override?: string | undefined;
}): string {
  const explicit = options.override?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    return explicit;
  }
  let end = options.homeDir.length;
  while (end > 0 && options.homeDir.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  const base = options.homeDir.slice(0, end);
  if (options.platform === "darwin") {
    return `${base}/Library/Application Support/Airdust`;
  }
  return `${base}/.airdust-dev`;
}
