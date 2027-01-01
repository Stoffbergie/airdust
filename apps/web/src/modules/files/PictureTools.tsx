import { type RefObject, useEffect, useState } from "react";

import { Icon } from "../../ui/icons/icon.tsx";
import { toUnsentFileUrl } from "../chat/messages/messageFiles.ts";
import { removePicture } from "../writing/editor/writtenEditing.ts";
import { MailImageLightbox } from "./MailImageLightbox.tsx";

const PASTED_PICTURE = {
  name: "image.png",
  mimeType: "image/png",
  sizeBytes: 0,
  sizeLabel: "",
  isInline: false,
  isDownloaded: true,
};

function findPicture(target: EventTarget | null): HTMLImageElement | undefined {
  const isPicture = target instanceof HTMLImageElement && target.dataset["fileId"] !== undefined;
  return isPicture ? target : undefined;
}

/** Lets the pictures in a text be removed with the mouse, and shows the one that is clicked large. */
export function PictureTools(props: { readonly boxRef: RefObject<HTMLDivElement | null> }) {
  const { boxRef } = props;
  const [hovered, setHovered] = useState<HTMLImageElement>();
  const [openedId, setOpenedId] = useState<string>();
  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const onMove = (event: MouseEvent) => setHovered(findPicture(event.target));
    const onInput = () => setHovered(undefined);
    const onClick = (event: MouseEvent) => {
      const picture = findPicture(event.target);
      if (picture !== undefined) setOpenedId(picture.dataset["fileId"]);
    };
    const onLeave = ({ relatedTarget }: MouseEvent) => {
      const isOnTool = relatedTarget instanceof Element && relatedTarget.closest("button") !== null;
      if (!isOnTool) setHovered(undefined);
    };
    box.addEventListener("mouseover", onMove);
    box.addEventListener("mouseleave", onLeave);
    box.addEventListener("input", onInput);
    box.addEventListener("click", onClick);
    return () => {
      box.removeEventListener("mouseover", onMove);
      box.removeEventListener("mouseleave", onLeave);
      box.removeEventListener("input", onInput);
      box.removeEventListener("click", onClick);
    };
  }, [boxRef]);
  return (
    <>
      {hovered !== undefined && (
        <button
          type="button"
          aria-label="Remove picture"
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onMouseLeave={() => setHovered(undefined)}
          onClick={() => {
            if (boxRef.current?.contains(hovered) === true) {
              removePicture(boxRef.current, hovered);
            }
            setHovered(undefined);
          }}
          style={{
            left: hovered.offsetLeft + hovered.offsetWidth - 28,
            top: hovered.offsetTop + 6,
          }}
          className="absolute grid size-[22px] cursor-pointer place-items-center rounded-full bg-black/60 text-white hover:bg-black/75"
        >
          <Icon name="x" size="small" />
        </button>
      )}
      {openedId !== undefined && (
        <MailImageLightbox
          itemId="unsent"
          att={{ ...PASTED_PICTURE, id: openedId }}
          src={toUnsentFileUrl(openedId)}
          onClose={() => setOpenedId(undefined)}
        />
      )}
    </>
  );
}
