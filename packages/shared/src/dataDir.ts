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
  const base = options.homeDir.replace(/\/+$/, "");
  if (options.platform === "darwin") {
    return `${base}/Library/Application Support/Airdust`;
  }
  return `${base}/.airdust-dev`;
}
