import { FileName } from "../../../ui/file-name.tsx";
import { FileTypeIcon } from "../../../ui/icons/file-type-icon.tsx";
import type { ChannelDetailsView, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { DetailsRow } from "./DetailsRow.tsx";
import { DetailsSection } from "./DetailsSection.tsx";
import { SmallPicture } from "./SmallPicture.tsx";
import { isPicture } from "./useSteadyShared.ts";

type SharedFile = ChannelDetailsView["sharedFiles"][number];

/** What a file looks like: a small picture of a picture, and else the icon of its kind. */
function FileLook({ file }: { readonly file: SharedFile }) {
  const icon = <FileTypeIcon name={file.name} size={19} />;
  return (
    <span className="inline-flex h-8 w-11 items-center justify-center overflow-hidden rounded-[6px] bg-soft">
      {isPicture(file) ? (
        <SmallPicture messageId={file.messageId} fileId={file.id} fallback={icon} />
      ) : (
        icon
      )}
    </span>
  );
}

/** The latest files. One goes to the message it came with, where it can be opened and saved. */
export function SharedFiles(props: {
  readonly files: ChannelDetailsView["sharedFiles"];
  readonly onShowMessage: (message: FocusedChatMessage) => void;
}) {
  const { files } = props;
  if (files.length === 0) return null;
  return (
    <DetailsSection title="Files">
      <div className="flex flex-col">
        {files.map((file) => (
          <DetailsRow
            key={file.id}
            icon={<FileLook file={file} />}
            title={<FileName name={file.name} />}
            note={[file.sent, file.sizeLabel].filter(Boolean).join(", ")}
            onClick={() =>
              props.onShowMessage({
                messageId: file.messageId,
                threadParentId: file.parentId ?? null,
              })
            }
          />
        ))}
      </div>
    </DetailsSection>
  );
}
