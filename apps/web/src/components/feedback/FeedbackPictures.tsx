import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";

import {
  addPictures,
  MAX_PICTURES,
  removePicture,
  replacePicture,
} from "../../lib/feedback/feedbackActions.ts";
import { type DraftPicture, useFeedback } from "../../lib/feedback/feedbackState.ts";
import { HidePartsDialog } from "./HidePartsDialog.tsx";

function PictureTile(props: {
  readonly picture: DraftPicture;
  readonly name: string;
  readonly onOpen: () => void;
}) {
  const { picture, name } = props;
  return (
    <div className="relative h-[94px] max-w-[150px] min-w-0 flex-[1_0_112px] overflow-hidden rounded-[10px] bg-soft">
      <button
        type="button"
        aria-label={`Hide parts of ${name}`}
        onClick={props.onOpen}
        className="block h-full w-full cursor-pointer"
      >
        <img
          src={picture.dataUrl}
          alt=""
          className="h-full w-full object-cover object-[left_top]"
        />
      </button>
      <button
        type="button"
        aria-label={`Take out ${name}`}
        onClick={() => removePicture(picture.id)}
        className="airdust-press absolute top-1.5 right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-black/72 text-white hover:bg-black"
      >
        <X size={11} strokeWidth={2.6} aria-hidden="true" />
      </button>
    </div>
  );
}

/** The pictures that go with a report. They can also be pasted or dropped anywhere in the panel. */
export function FeedbackPictures() {
  const { pictures } = useFeedback().draft;
  const inputRef = useRef<HTMLInputElement>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const openPicture = pictures.find(({ id }) => id === openId);
  return (
    <div className="flex flex-wrap gap-2.5">
      {pictures.map((picture, index) => (
        <PictureTile
          key={picture.id}
          picture={picture}
          name={
            picture.origin === "window" ? "the picture of Airdust" : `picture ${String(index + 1)}`
          }
          onOpen={() => setOpenId(picture.id)}
        />
      ))}
      {pictures.length < MAX_PICTURES && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="airdust-press inline-flex h-[94px] w-[94px] flex-none cursor-pointer flex-col items-center justify-center gap-[7px] rounded-[10px] bg-ink/6 text-[12.5px] leading-4 font-medium text-ink-muted hover:text-ink"
        >
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          Picture
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) void addPictures(files);
        }}
      />
      {openPicture !== undefined && (
        <HidePartsDialog
          picture={openPicture}
          onDone={(dataUrl) => {
            if (dataUrl !== undefined) replacePicture(openPicture.id, dataUrl);
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}
