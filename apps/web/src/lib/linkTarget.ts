const ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@.]+$/;
const HOST_RE = /^[^\s/?#.]+(?:\.[^\s/?#.]+)+(?:[/?#]\S*)?$/;

/** Reads what was typed as a link, adding the part people leave out. Nothing when it is not one. */
export function readLinkTarget(typed: string): string | undefined {
  const address = typed.trim();
  if (/^https?:\/\/[^\s/?#]\S*$/i.test(address)) return URL.canParse(address) ? address : undefined;
  if (/^mailto:[^\s@]+@\S+$/i.test(address)) return address;
  if (ADDRESS_RE.test(address)) return `mailto:${address}`;
  return HOST_RE.test(address) && !address.includes("://") ? `https://${address}` : undefined;
}
