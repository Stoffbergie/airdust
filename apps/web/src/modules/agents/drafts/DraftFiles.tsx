import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { AttachmentChip } from "../../../ui/attachment-chip.tsx";
import { groupFiles, toUnsentFileUrl } from "../../chat/messages/messageFiles.ts";
import { MailImageLightbox } from "../../files/MailImageLightbox.tsx";

/** What goes out with a draft: its pictures small, each opening large, and the name of every file. */
export function DraftFiles({ files }: { readonly files: ReadonlyArray<AttachmentView> }) {
  const [notShownIds, setNotShownIds] = useState<ReadonlySet<string>>(() => new Set());
  const [opened, setOpened] = useState<AttachmentView>();
  if (files.length === 0) return null;
  const { photo: pictures } = groupFiles(files, notShownIds);
  return (
    <div className="mt-2 grid max-h-[180px] gap-2 overflow-y-auto">
      {pictures.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {pictures.map((picture) => (
            <button
              key={picture.id}
              type="button"
              aria-label={`Open photo ${picture.name}`}
              onClick={() => setOpened(picture)}
              className="block cursor-pointer overflow-hidden rounded-[10px] bg-ink/6"
            >
              <img
                src={toUnsentFileUrl(picture.id)}
                alt=""
                onError={() => setNotShownIds((ids) => new Set(ids).add(picture.id))}
                className="h-[88px] max-w-[200px] min-w-[44px] object-contain"
              />
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {files.map((file) => (
          <AttachmentChip key={file.id} name={file.name} size={file.sizeLabel} />
        ))}
      </div>
      {opened !== undefined && (
        <MailImageLightbox
          itemId="unsent"
          att={opened}
          src={toUnsentFileUrl(opened.id)}
          onClose={() => setOpened(undefined)}
        />
      )}
    </div>
  );
}
