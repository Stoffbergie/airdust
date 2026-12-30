import { useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { groupFiles } from "../lib/messageFiles.ts";
import { PhotoGrid } from "./PhotoGrid.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";

/** What goes out with a draft: its pictures, and the names of other files. */
export function DraftFiles({ files }: { readonly files: ReadonlyArray<AttachmentView> }) {
  const [notShownIds, setNotShownIds] = useState<ReadonlySet<string>>(() => new Set());
  if (files.length === 0) return null;
  const { photo: photos } = groupFiles(files, notShownIds);
  return (
    <div className="mt-2 grid max-h-[180px] gap-2 overflow-y-auto">
      {photos.length > 0 && (
        <PhotoGrid
          itemId="unsent-draft"
          photos={photos}
          onNotShown={(id) => setNotShownIds((ids) => new Set(ids).add(id))}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {files.map((file) => (
          <AttachmentChip key={file.id} name={file.name} size={file.sizeLabel} />
        ))}
      </div>
    </div>
  );
}
