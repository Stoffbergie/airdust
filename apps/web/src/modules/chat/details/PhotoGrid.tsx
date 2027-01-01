import { type ReactNode, useEffect, useState } from "react";

import type { SharedFileView } from "@airdust/contracts";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { toFileUrl } from "../messages/messageFiles.ts";

/** How many photos stand beside each other. */
export const PHOTO_COLUMNS = 4;

interface PhotoGridProps {
  readonly photos: ReadonlyArray<SharedFileView>;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}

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
 * Photos. One goes to the message it came with, where it can be seen large. An old one without a
 * known place shows an icon.
 */
export function PhotoGrid({ photos, onShowMessage }: PhotoGridProps) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {photos.map(({ id, name, messageId, parentId = null, isPlaceMissing }) => (
        <button
          key={id}
          type="button"
          aria-label={`Show photo ${name}`}
          onClick={() => onShowMessage({ messageId, threadParentId: parentId })}
          className="group/photo inline-flex aspect-square w-full cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-soft text-ink-muted"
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
  );
}
