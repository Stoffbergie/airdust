import { useState } from "react";

import type { SharedLinkView } from "@airdust/contracts";
import { isPublicPage } from "@airdust/shared/links/pageLinks";

import { GitHubMark } from "../../../ui/icons/github-mark.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { describeLink, isGitHubLink } from "../../links/linkNames.ts";
import { useSenderIconUrl } from "../../people/senderIconCache.ts";
import { DetailsRow } from "./DetailsRow.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { ShowAllButton } from "./ShowAllButton.tsx";
import { useChatLinks } from "./useChatLinks.ts";

const FIRST_SHOWN = 3;
/** Airdust reads no further back than this many links. */
const MOST_READ = 200;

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

/** The links that were sent in a conversation: the latest few, or all of them. */
export function SharedLinks(props: {
  readonly channelId: string;
  readonly messages: ReadonlyArray<ChatEntry>;
}) {
  const links = useChatLinks(props.channelId, props.messages);
  const [isOpen, setIsOpen] = useState(false);
  if (links.length === 0) return null;
  return (
    <DetailsSection
      title="Links"
      action={
        links.length > FIRST_SHOWN && (
          <ShowAllButton
            label={`${links.length < MOST_READ ? "All" : "Latest"} ${String(links.length)}`}
            what="links"
            isOpen={isOpen}
            onToggle={() => setIsOpen(!isOpen)}
          />
        )
      }
    >
      <div className="flex flex-col">
        {links.slice(0, isOpen ? undefined : FIRST_SHOWN).map((link) => (
          <SharedLink key={link.url} link={link} />
        ))}
      </div>
    </DetailsSection>
  );
}
