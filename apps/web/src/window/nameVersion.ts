/** A build between two versions says how many changes later it is, and its commit. */
export function nameVersion(version: string, build: string | undefined): string {
  if (build === undefined) return `Airdust ${version}`;
  const [changes, commit] = build.split(".");
  return `Airdust ${version} + ${changes} changes (${commit})`;
}
