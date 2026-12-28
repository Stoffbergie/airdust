import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { File as FileIcon, Image, Paperclip } from "lucide-react";
import { type RefObject, useRef, useState } from "react";

import { COMPOSER_POPOVER } from "../lib/composerPopover.ts";
import { useDismissOnCover } from "../lib/dismissMenus.ts";
import { type AcceptedFiles, type PickedFile, PICTURE_TYPES } from "../lib/outgoingFiles.ts";
import { useRecentFiles } from "../lib/recentFiles.ts";
import { ComposerTool } from "./ComposerTool.tsx";
import { FileKindIcon } from "./ui/file-kind-icon.tsx";
import { FileName } from "./ui/file-name.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";

const ROW =
  "flex h-9 cursor-pointer items-center gap-[11px] rounded-[9px] px-[11px] text-[14px] font-medium text-ink outline-none";

/** What can go on a message: a picture or film, any file, or one that was sent before. */
export function ComposerAttachMenu(props: {
  /** The text box, which gets the cursor back. */
  readonly boxRef: RefObject<HTMLElement | null>;
  /** The account it goes out from. Only files sent from it before are offered. */
  readonly accountId: string | undefined;
  readonly accepted: AcceptedFiles;
  readonly onAttach: (files: ReadonlyArray<PickedFile>) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  useDismissOnCover(isOpen, () => setIsOpen(false));
  const mediaRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const takesAny = props.accepted === "any";
  const recent = useRecentFiles(props.accountId, isOpen).filter(
    (file) => takesAny || PICTURE_TYPES.includes(file.mimeType),
  );
  const pickers = [
    { ref: mediaRef, accept: takesAny ? "image/*,video/*" : PICTURE_TYPES },
    { ref: fileRef, accept: undefined },
  ];
  return (
    <Menu open={isOpen} onOpenChange={setIsOpen}>
      <MenuTrigger render={<ComposerTool label="Attach" icon={Paperclip} isActive={isOpen} />} />
      <MenuContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label="Attach"
        finalFocus={() =>
          props.boxRef.current?.offsetParent === null ? null : props.boxRef.current
        }
        className={`isolate w-[300px] p-[5px] ${COMPOSER_POPOVER}`}
      >
        <HoverGlide rows='[role^="menuitem"]' className="rounded-[9px] bg-soft" follows="focus" />
        <MenuItem value="media" className={ROW} onSelect={() => mediaRef.current?.click()}>
          <Image size={17} strokeWidth={1.6} className="shrink-0" aria-hidden="true" />
          {takesAny ? "Photo or video" : "Photo"}
        </MenuItem>
        {takesAny && (
          <MenuItem value="file" className={ROW} onSelect={() => fileRef.current?.click()}>
            <FileIcon size={17} strokeWidth={1.6} className="shrink-0" aria-hidden="true" />
            File from this Mac
          </MenuItem>
        )}
        {recent.length > 0 && (
          <>
            <MenuSeparator className="mx-[11px] my-[5px] h-px bg-hairline" />
            <MenuGroup>
              <MenuGroupLabel className="px-[11px] pt-1.5 pb-1 text-[12.5px] font-medium text-ink-muted">
                Used lately
              </MenuGroupLabel>
              {recent.map((file) => (
                <MenuItem
                  key={file.id}
                  value={file.id}
                  label={file.name}
                  className={ROW}
                  onSelect={() => props.onAttach([file])}
                >
                  <FileKindIcon name={file.name} />
                  <FileName name={file.name} className="flex-1" />
                </MenuItem>
              ))}
            </MenuGroup>
          </>
        )}
      </MenuContent>
      {pickers.map(({ ref, accept }) => (
        <input
          key={accept ?? "any"}
          ref={ref}
          type="file"
          multiple
          accept={accept}
          className="hidden"
          onChange={(event) => {
            props.onAttach([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      ))}
    </Menu>
  );
}
