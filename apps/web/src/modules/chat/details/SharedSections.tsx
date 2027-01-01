import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import type { SharedKind } from "./DetailsPages.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { FileRows } from "./FileRows.tsx";
import { LinkRows } from "./LinkRows.tsx";
import { PhotoGrid } from "./PhotoGrid.tsx";
import { MOST_SHARED_READ, ShowAllButton } from "./ShowAllButton.tsx";
import type { SharedInChat } from "./useSharedInChat.ts";

/** How many of each stand in the details, before the page with all of them. */
export const FIRST_SHOWN = { links: 3, photos: 8, files: 3 } as const;

/** The latest links, photos and files that were sent, each only when there are any. */
export function SharedSections(props: {
  readonly titles: Readonly<Record<SharedKind, string>>;
  readonly shared: SharedInChat;
  readonly onShowAll: (kind: SharedKind) => void;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  const { titles, shared, onShowAll, onShowMessage } = props;
  const { links, files } = shared;
  const photos = files?.photos ?? [];
  const otherFiles = files?.files ?? [];
  const showAll = (kind: SharedKind, count: number) =>
    count > FIRST_SHOWN[kind] && (
      <ShowAllButton
        count={count}
        isOnlyLatest={count >= MOST_SHARED_READ}
        what={kind}
        onClick={() => onShowAll(kind)}
      />
    );
  return (
    <>
      {links.length > 0 && (
        <DetailsSection title={titles.links} action={showAll("links", links.length)}>
          <LinkRows links={links.slice(0, FIRST_SHOWN.links)} />
        </DetailsSection>
      )}
      {photos.length > 0 && (
        <DetailsSection title={titles.photos} action={showAll("photos", photos.length)}>
          <PhotoGrid photos={photos.slice(0, FIRST_SHOWN.photos)} onShowMessage={onShowMessage} />
        </DetailsSection>
      )}
      {otherFiles.length > 0 && (
        <DetailsSection title={titles.files} action={showAll("files", otherFiles.length)}>
          <FileRows files={otherFiles.slice(0, FIRST_SHOWN.files)} onShowMessage={onShowMessage} />
        </DetailsSection>
      )}
    </>
  );
}
