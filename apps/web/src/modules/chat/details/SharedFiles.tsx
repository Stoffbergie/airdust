import { FileName } from "../../../ui/file-name.tsx";
import { FileTypeIcon } from "../../../ui/icons/file-type-icon.tsx";
import type { ChannelDetailsView, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { DetailsRow } from "./DetailsRow.tsx";
import { DetailsSection } from "./DetailsSection.tsx";

/** The latest files. One goes to the message it came with, where it can be opened and saved. */
export function SharedFiles(props: {
  readonly files: ChannelDetailsView["sharedFiles"];
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  if (props.files.length === 0) return null;
  return (
    <DetailsSection title="Files">
      <div className="flex flex-col">
        {props.files.map(({ id, name, sent, sizeLabel, messageId, parentId = null }) => (
          <DetailsRow
            key={id}
            icon={<FileTypeIcon name={name} size={19} />}
            title={<FileName name={name} />}
            note={[sent, sizeLabel].filter(Boolean).join(", ")}
            onClick={() => props.onShowMessage({ messageId, threadParentId: parentId })}
          />
        ))}
      </div>
    </DetailsSection>
  );
}
