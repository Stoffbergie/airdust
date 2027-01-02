import { type ReactNode, useEffect, useState } from "react";

import type { SharedFileView } from "@airdust/contracts";

import { Icon } from "../../../ui/icons/icon.tsx";
import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { toPreviewUrl } from "../messages/messageFiles.ts";

/** How many photos stand beside each other. */
export const PHOTO_COLUMNS = 4;

interface PhotoGridProps {
  readonly photos: ReadonlyArray<SharedFileView>;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}

/**
 * The small picture of a file, or what stands for it. One that failed is tried again once online or
 * changed.
 */
function SmallPicture(props: { readonly photo: SharedFileView; readonly fallback: ReactNode }) {
  const src = toPreviewUrl(props.photo.messageId, props.photo);
  const [failedSrc, setFailedSrc] = useState<string>();
  useEffect(() => {
    const retry = () => setFailedSrc(undefined);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  if (failedSrc === src) return props.fallback;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailedSrc(src)}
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
      {photos.map((photo) => (
        <button
          key={photo.id}
          type="button"
          aria-label={`Show photo ${photo.name}`}
          onClick={() =>
            onShowMessage({ messageId: photo.messageId, threadParentId: photo.parentId ?? null })
          }
          className="group/photo inline-flex aspect-square w-full cursor-pointer items-center justify-center overflow-hidden rounded-[10px] bg-soft text-ink-muted"
        >
          {photo.isPlaceMissing === true ? (
            <Icon name="image" size="large" />
          ) : (
            <SmallPicture photo={photo} fallback={<Icon name="image" size="large" />} />
          )}
        </button>
      ))}
    </div>
  );
}
