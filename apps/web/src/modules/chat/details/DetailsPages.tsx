import { type ReactNode, type RefObject, useContext, useRef, useState } from "react";

import type { ChannelMemberView, SharedFilesView, SharedFileView } from "@airdust/contracts";

import { useRowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import { SearchField } from "../../../ui/search-field.tsx";
import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { describeLink } from "../../links/linkNames.ts";
import type { PanePage } from "../conversation/ChatSidePane.tsx";
import { ChatMemberFinder } from "../finder/ChatMemberFinder.tsx";
import { matchesWordStarts } from "../finder/chatSearch.ts";
import type { LookedAtDetail } from "../finder/chatSpotlight.ts";
import { ChatPersonContext, type PickedPerson } from "../people/chatPersonContext.ts";
import { PersonDetails } from "../people/PersonDetails.tsx";
import { FileRows } from "./FileRows.tsx";
import { LinkRows } from "./LinkRows.tsx";
import { PaneBody } from "./PaneBody.tsx";
import { PHOTO_COLUMNS, PhotoGrid } from "./PhotoGrid.tsx";
import { usePanePages } from "./usePanePages.ts";
import { usePhotoPlaces } from "./usePhotoPlaces.ts";
import { pickSentBy, type SharedInChat, useSharedInChat } from "./useSharedInChat.ts";

/** What of a conversation has a page with all of it. */
export type SharedKind = "links" | "photos" | "files";

/** A page over the details. */
type DetailsPage =
  | { readonly kind: "people" }
  | { readonly kind: "person"; readonly picked: PickedPerson }
  | {
      readonly kind: SharedKind;
      /** Only what this person sent. */
      readonly sentBy?: PickedPerson;
    };

/** The people of a conversation, as the details list them. */
export interface ListedPeople {
  readonly title: string;
  readonly people: ReadonlyArray<ChannelMemberView>;
  readonly isEveryone: boolean;
  readonly total: number;
}

interface DetailsPagesOptions {
  readonly listed?: ListedPeople | undefined;
  readonly messages: ReadonlyArray<ChatEntry>;
  /** What stands there until all files are read. */
  readonly latestFiles?: SharedFilesView;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
}

/** What the parts and the pages are called. */
export const SHARED_TITLES = { links: "Links", photos: "Photos", files: "Files" } as const;
/** Of the narrowest pane, as too many in sight is better than too few. */
const PHOTO_LINE_PX = 60;

/** A search field with everything of one kind under it, as far as it has the typed words. */
function FoundPage<Entry>(props: {
  readonly kind: SharedKind;
  readonly entries: ReadonlyArray<Entry>;
  readonly toText: (entry: Entry) => string;
  readonly children: (
    found: ReadonlyArray<Entry>,
    paneRef: RefObject<HTMLElement | null>,
  ) => ReactNode;
}) {
  const { kind, entries, toText } = props;
  const [query, setQuery] = useState("");
  const paneRef = useRef<HTMLDivElement>(null);
  const isSearching = query.trim() !== "";
  const found = isSearching
    ? entries.filter((entry) => matchesWordStarts(toText(entry), query))
    : entries;
  return (
    <>
      <div className="px-6 pt-[18px] pb-2.5">
        <SearchField label={`Search ${kind}`} value={query} onSearch={setQuery} />
      </div>
      <div ref={paneRef} className="relative min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        {props.children(found, paneRef)}
        {found.length === 0 && isSearching && (
          <p className="py-2.5 text-[14px] text-ink-muted">Nothing found</p>
        )}
      </div>
    </>
  );
}

/**
 * Looks up the place of the old photos that are in sight, and of none below them. Those of one
 * person are only shown as far as they are known.
 */
function AllPhotos(props: {
  readonly photos: ReadonlyArray<SharedFileView>;
  readonly isOfOnePerson: boolean;
  readonly paneRef: RefObject<HTMLElement | null>;
  readonly onPlaceFound: () => void;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  const { photos, isOfOnePerson, paneRef, onPlaceFound, onShowMessage } = props;
  const { channelId, revision } = useContext(ChatPersonContext);
  const { bottom } = useRowsInView(paneRef);
  const reached = Math.ceil(bottom / PHOTO_LINE_PX) * PHOTO_COLUMNS;
  usePhotoPlaces(channelId, photos, {
    revision,
    count: isOfOnePerson ? 0 : reached,
    onFound: onPlaceFound,
  });
  return <PhotoGrid photos={photos} onShowMessage={onShowMessage} />;
}

const describeFile = ({ name, sent }: SharedFileView) => `${name} ${sent}`;

function SharedPage(props: {
  readonly kind: SharedKind;
  readonly shared: SharedInChat;
  readonly isOfOnePerson: boolean;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  const { kind, shared, isOfOnePerson, onShowMessage } = props;
  if (kind === "links") {
    return (
      <FoundPage
        kind={kind}
        entries={shared.links}
        toText={(link) => {
          const { name, site = "" } = describeLink(link);
          return `${name} ${site} ${link.sent} ${link.url}`;
        }}
      >
        {(links) => <LinkRows links={links} />}
      </FoundPage>
    );
  }
  return (
    <FoundPage kind={kind} entries={shared.files?.[kind] ?? []} toText={describeFile}>
      {(files, paneRef) =>
        kind === "photos" ? (
          <AllPhotos
            photos={files}
            isOfOnePerson={isOfOnePerson}
            paneRef={paneRef}
            onPlaceFound={shared.onPlaceFound}
            onShowMessage={onShowMessage}
          />
        ) : (
          <FileRows files={files} onShowMessage={onShowMessage} />
        )
      }
    </FoundPage>
  );
}

function PeoplePage(props: {
  readonly listed: ListedPeople;
  readonly onOpenPerson: (picked: PickedPerson) => void;
  readonly onLookAt: (detail: LookedAtDetail) => void;
}) {
  const { listed, onLookAt } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  return (
    <PaneBody paneRef={paneRef} hasSearch>
      <ChatMemberFinder
        people={listed.people}
        isEveryone={listed.isEveryone}
        total={listed.total}
        paneRef={paneRef}
        onOpenPerson={props.onOpenPerson}
        onLookedAt={(personId) => onLookAt(personId === undefined ? null : { personId })}
      />
    </PaneBody>
  );
}

/**
 * The pages that open over the details of a conversation, a person or a group, and everything that
 * was sent in the conversation for them.
 */
export function useDetailsPages(options: DetailsPagesOptions) {
  const { listed, messages, latestFiles, onShowMessage, onLookAt } = options;
  const { channelId } = useContext(ChatPersonContext);
  const { shared, ofEveryone } = useSharedInChat(channelId, messages, latestFiles);
  const { opened, open, ...leaving } = usePanePages<DetailsPage>();
  const openPage = (page: DetailsPage) => {
    onLookAt(null);
    open(page);
  };
  const openPerson = (picked: PickedPerson) => openPage({ kind: "person", picked });
  const describePage = (page: DetailsPage): Omit<PanePage, "number"> => {
    if (page.kind === "people") {
      return {
        title: listed?.title ?? "People",
        content: listed && (
          <PeoplePage listed={listed} onOpenPerson={openPerson} onLookAt={onLookAt} />
        ),
      };
    }
    if (page.kind === "person") {
      const { picked } = page;
      return {
        title: "Profile",
        content: (
          <PaneBody>
            <PersonDetails
              picked={picked}
              shared={shared}
              onShowAll={(kind) => openPage({ kind, sentBy: picked })}
              onShowMessage={onShowMessage}
            />
          </PaneBody>
        ),
      };
    }
    const { kind, sentBy } = page;
    const shown = sentBy === undefined ? ofEveryone : pickSentBy(shared, sentBy.personId);
    return {
      title: SHARED_TITLES[kind],
      content: (
        <SharedPage
          kind={kind}
          shared={shown}
          isOfOnePerson={sentBy !== undefined}
          onShowMessage={onShowMessage}
        />
      ),
    };
  };
  return {
    shared,
    ofEveryone,
    openPage,
    openPerson,
    pages: {
      ...leaving,
      opened: opened.map(({ number, page }) => ({ number, ...describePage(page) })),
    },
  };
}
