import type { SharedLinkView } from "@airdust/contracts";
import { nameAddress, readHost } from "@airdust/shared/links/webAddressNames";

const GITHUB_REPOSITORY = /^\/[^/]+\/([^/]+)\/?$/;
const GITHUB_DISCUSSED = /^\/[^/]+\/([^/]+)\/(pull|issues)\/(\d+)/;

/** What a page on GitHub is about: `airdust`, or `airdust, pull request 633`. */
function nameGitHubPage(url: string): string | undefined {
  const { pathname } = new URL(url);
  const [, repository, kind, number] = GITHUB_DISCUSSED.exec(pathname) ?? [];
  if (repository === undefined) return GITHUB_REPOSITORY.exec(pathname)?.[1];
  return `${repository}, ${kind === "pull" ? "pull request" : "issue"} ${number ?? ""}`;
}

export const isGitHubLink = (url: string) => readHost(url) === "github.com";

/** Names a link by its page, and says its site when the name does not. */
export function describeLink({ url, title }: SharedLinkView): {
  readonly name: string;
  readonly site: string | undefined;
} {
  const page = URL.canParse(url) && isGitHubLink(url) ? nameGitHubPage(url) : undefined;
  if (page !== undefined) return { name: page, site: undefined };
  if (title === undefined) return { name: nameAddress(url), site: undefined };
  return { name: title, site: readHost(url) };
}
