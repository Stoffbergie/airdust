import type { SharedLinkView } from "@airdust/contracts";
import { isPublicPage } from "@airdust/shared/links/pageLinks";

import { GitHubMark } from "../../../ui/icons/github-mark.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { describeLink, isGitHubLink } from "../../links/linkNames.ts";
import { useSenderIconUrl } from "../../people/senderIconCache.ts";
import { DetailsRow } from "./DetailsRow.tsx";

/** The icon of the site a link is on, or a globe. Only the site of a public page is asked. */
function SiteIcon({ url }: { readonly url: string }) {
  const isKnown = isGitHubLink(url);
  const isAsked = !isKnown && isPublicPage(url);
  const iconUrl = useSenderIconUrl(isAsked ? `icon@${new URL(url).hostname}` : undefined);
  if (isKnown) return <GitHubMark size={18} />;
  if (iconUrl === null) return <Icon name="globe" size="large" />;
  return <img src={iconUrl} alt="" className="size-[18px] rounded-[4px] object-contain" />;
}

function SharedLink({ link }: { readonly link: SharedLinkView }) {
  const { name, site } = describeLink(link);
  return (
    <DetailsRow
      icon={<SiteIcon url={link.url} />}
      title={<span className="truncate">{name}</span>}
      note={site === undefined ? link.sent : `${link.sent}, ${site}`}
      href={link.url}
    />
  );
}

/** Links, each opening its page. */
export function LinkRows({ links }: { readonly links: ReadonlyArray<SharedLinkView> }) {
  return (
    <div className="flex flex-col">
      {links.map((link) => (
        <SharedLink key={link.url} link={link} />
      ))}
    </div>
  );
}
