import { Icon } from "../../../ui/icons/icon.tsx";
import type { ChannelDetailsView, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { DetailsSection } from "./DetailsSection.tsx";
import { SmallPicture } from "./SmallPicture.tsx";

/** The latest photos. One goes to the message it came with, where it can be seen large. */
export function SharedPhotos(props: {
  readonly photos: ChannelDetailsView["sharedPhotos"];
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  if (props.photos.length === 0) return null;
  return (
    <DetailsSection title="Photos">
      <div className="flex flex-wrap gap-2">
        {props.photos.map(({ id, name, messageId, parentId = null }) => (
          <button
            key={id}
            type="button"
            aria-label={`Show photo ${name}`}
            onClick={() => props.onShowMessage({ messageId, threadParentId: parentId })}
            className="group/photo inline-flex size-[76px] cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-soft text-ink-muted"
          >
            <SmallPicture
              messageId={messageId}
              fileId={id}
              fallback={<Icon name="image" size="large" />}
              className="transition-opacity duration-150 group-hover/photo:opacity-88"
            />
          </button>
        ))}
      </div>
    </DetailsSection>
  );
}
