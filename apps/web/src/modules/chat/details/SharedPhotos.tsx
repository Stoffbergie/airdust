import { type ReactNode, useEffect, useMemo, useState } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { ChannelDetailsView, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { toFileUrl } from "../messages/messageFiles.ts";
import { DetailsSection } from "./DetailsSection.tsx";
import { useOlderFiles } from "./useOlderFiles.ts";

/** The small picture of a file, or what stands for it. One that failed is tried again once online. */
function SmallPicture(props: {
  readonly messageId: string;
  readonly fileId: string;
  readonly fallback: ReactNode;
}) {
  const [isFailed, setIsFailed] = useState(false);
  useEffect(() => {
    const retry = () => setIsFailed(false);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  if (isFailed) return props.fallback;
  return (
    <img
      src={toFileUrl(props.messageId, props.fileId, "preview")}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setIsFailed(true)}
      className="size-full object-cover transition-opacity duration-150 group-hover/photo:opacity-88"
    />
  );
}

/**
 * The latest photos. One goes to the message it came with, where it can be seen large. An old one
 * without a known place is looked up, and shows its icon until then.
 */
export function SharedPhotos(props: {
  readonly channelId: string;
  readonly revision: number;
  readonly photos: ChannelDetailsView["sharedPhotos"];
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  const { channelId, revision, photos } = props;
  const oldestFirst = useMemo(
    () => photos.toReversed().map((photo) => ({ id: photo.messageId, attachments: [photo] })),
    [photos],
  );
  useOlderFiles(channelId, oldestFirst, revision);
  if (photos.length === 0) return null;
  return (
    <DetailsSection title="Photos">
      <div className="flex flex-wrap gap-2">
        {photos.map(({ id, name, messageId, parentId = null, isPlaceMissing }) => (
          <button
            key={id}
            type="button"
            aria-label={`Show photo ${name}`}
            onClick={() => props.onShowMessage({ messageId, threadParentId: parentId })}
            className="group/photo inline-flex size-[76px] cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-soft text-ink-muted"
          >
            {isPlaceMissing === true ? (
              <Icon name="image" size="large" />
            ) : (
              <SmallPicture
                messageId={messageId}
                fileId={id}
                fallback={<Icon name="image" size="large" />}
              />
            )}
          </button>
        ))}
      </div>
    </DetailsSection>
  );
}
