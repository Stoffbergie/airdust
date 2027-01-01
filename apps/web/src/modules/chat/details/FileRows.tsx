import type { SharedFileView } from "@airdust/contracts";

import { FileName } from "../../../ui/file-name.tsx";
import { FileTypeIcon } from "../../../ui/icons/file-type-icon.tsx";
import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { DetailsRow } from "./DetailsRow.tsx";

/** Files. One goes to the message it came with, where it can be opened and saved. */
export function FileRows({
  files,
  onShowMessage,
}: {
  readonly files: ReadonlyArray<SharedFileView>;
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  return (
    <div className="flex flex-col">
      {files.map(({ id, name, sent, sizeLabel, messageId, parentId = null }) => (
        <DetailsRow
          key={id}
          icon={<FileTypeIcon name={name} size={19} />}
          title={<FileName name={name} />}
          note={[sent, sizeLabel].filter(Boolean).join(", ")}
          onClick={() => onShowMessage({ messageId, threadParentId: parentId })}
        />
      ))}
    </div>
  );
}
