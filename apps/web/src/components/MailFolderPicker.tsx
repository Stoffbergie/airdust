import { Folder, FolderPlus } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import {
  type ChosenFolder,
  describeFamiliar,
  findFolders,
  useMoveFolders,
} from "../lib/moveFolders.ts";
import { PopPanel } from "./ui/pop-panel.tsx";

const ICON = { size: 17, strokeWidth: 1.7, "aria-hidden": true } as const;

function PickRow(props: {
  readonly id: string;
  readonly label: string;
  readonly note?: string | undefined;
  readonly picture?: ReactNode;
  readonly isActive: boolean;
  readonly onPick: () => void;
}) {
  return (
    <button
      id={props.id}
      type="button"
      role="option"
      aria-selected={props.isActive}
      tabIndex={-1}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onPick}
      className={`flex h-[38px] w-full cursor-pointer items-center gap-3 rounded-[9px] px-[11px] text-left text-[14px] font-medium text-ink hover:bg-soft ${
        props.isActive ? "bg-soft" : ""
      }`}
    >
      {props.picture !== undefined && (
        <span className="inline-flex shrink-0 text-ink-muted">{props.picture}</span>
      )}
      <span
        title={props.label}
        className={`min-w-0 truncate ${props.note === undefined ? "flex-1" : "max-w-[60%] shrink-0"}`}
      >
        {props.label}
      </span>
      {props.note !== undefined && (
        <span
          title={props.note}
          className="ml-auto min-w-0 truncate text-[13px] font-normal text-ink-muted tabular-nums"
        >
          {props.note}
        </span>
      )}
    </button>
  );
}

function focusAtOnce(input: HTMLInputElement | null): void {
  input?.focus();
}

function keepInView(row: HTMLDivElement | null): void {
  row?.scrollIntoView({ block: "nearest" });
}

function PickerLine(props: {
  readonly isActive: boolean;
  readonly onPoint: () => void;
  readonly children: ReactNode;
}) {
  return (
    <div
      ref={props.isActive ? keepInView : undefined}
      onPointerMove={props.onPoint}
      className="[contain-intrinsic-size:auto_38px] [content-visibility:auto]"
    >
      {props.children}
    </div>
  );
}

function FolderOptions(props: {
  readonly listId: string;
  readonly found: ReturnType<typeof findFolders>;
  readonly active: number;
  readonly name: string;
  readonly showNew: boolean;
  readonly onPoint: (index: number) => void;
  readonly onPickFolder: (folder: ChosenFolder) => void;
  readonly onMakeFolder: () => void;
}) {
  const { listId, found, active, name, showNew, onPoint, onPickFolder, onMakeFolder } = props;
  const lastIndex = found.length;
  const optionId = (index: number) => `${listId}-option-${String(index)}`;
  return (
    <div
      id={listId}
      role="listbox"
      aria-label="Folders"
      className="max-h-[min(50vh,304px)] overflow-y-auto"
    >
      {found.map((folder, index) => (
        <PickerLine key={folder.id} isActive={index === active} onPoint={() => onPoint(index)}>
          <PickRow
            id={optionId(index)}
            label={folder.name}
            note={describeFamiliar(folder)}
            picture={<Folder {...ICON} />}
            isActive={index === active}
            onPick={() => onPickFolder({ name: folder.name, folderId: folder.id })}
          />
        </PickerLine>
      ))}
      {showNew && (
        <PickerLine isActive={active === lastIndex} onPoint={() => onPoint(lastIndex)}>
          <PickRow
            id={optionId(lastIndex)}
            label={name !== "" ? `New folder “${name}”` : "New folder"}
            picture={<FolderPlus {...ICON} />}
            isActive={active === lastIndex}
            onPick={onMakeFolder}
          />
        </PickerLine>
      )}
    </div>
  );
}

function FolderSearch(props: {
  readonly inboxId: string;
  readonly onPick: (folder: ChosenFolder) => void;
}) {
  const listId = useId();
  const answer = useMoveFolders(props.inboxId);
  const [query, setQuery] = useState("");
  const [isNaming, setIsNaming] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const name = query.trim();
  const found = findFolders(answer?.folders ?? [], isNaming ? "" : query);
  const lastIndex = found.length;
  const active = isNaming ? lastIndex : Math.min(activeIndex, lastIndex);
  const activeOptionId = answer !== undefined ? `${listId}-option-${String(active)}` : undefined;

  const search = (text: string) => {
    setQuery(text);
    setActiveIndex(0);
  };
  const makeFolder = () => {
    if (name === "") setIsNaming(true);
    else props.onPick({ name, newFolderName: name });
  };
  const pickActive = () => {
    const folder = found[active];
    if (folder === undefined) makeFolder();
    else props.onPick({ name: folder.name, folderId: folder.id });
  };
  const step = (by: number) => {
    setIsNaming(false);
    setActiveIndex((active + by + lastIndex + 1) % (lastIndex + 1));
  };
  const startOver = (event: KeyboardEvent) => {
    if (query === "" && !isNaming) return;
    event.stopPropagation();
    setIsNaming(false);
    search("");
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const keys: Record<string, () => void> = {
      Enter: pickActive,
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
    };
    const act = keys[event.key];
    if (event.key === "Escape") startOver(event);
    if (act === undefined || answer === undefined) return;
    event.preventDefault();
    act();
  };

  if (answer?.unavailable !== undefined) {
    return <p className="px-[11px] py-2 text-[14px] text-ink-secondary">{answer.unavailable}</p>;
  }
  return (
    <>
      <input
        ref={focusAtOnce}
        role="combobox"
        aria-expanded={answer !== undefined}
        aria-autocomplete="list"
        aria-controls={listId}
        aria-activedescendant={activeOptionId}
        value={query}
        onChange={(event) => search(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
        aria-label={isNaming ? "Name of the folder" : "Find a folder"}
        placeholder={isNaming ? "Name of the folder" : "Move to…"}
        autoComplete="off"
        className="mb-1 h-[38px] w-full rounded-[10px] bg-soft px-[11px] text-[14px] text-ink outline-none placeholder:text-ink-muted"
      />
      <FolderOptions
        listId={listId}
        found={found}
        active={active}
        name={name}
        showNew={answer !== undefined}
        onPoint={setActiveIndex}
        onPickFolder={props.onPick}
        onMakeFolder={makeFolder}
      />
    </>
  );
}

/** Asks which folder a conversation goes to: type to find one, or make a new one. */
export function MailFolderPicker(props: {
  readonly inboxId: string;
  readonly anchor: HTMLElement | null;
  readonly onPick: (folder: ChosenFolder) => void;
  readonly onClose: () => void;
}) {
  const pick = (folder: ChosenFolder) => {
    props.onClose();
    props.onPick(folder);
  };
  return (
    <PopPanel
      label="Move to"
      anchor={props.anchor}
      returnFocus
      align="end"
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) props.onClose();
      }}
    >
      <FolderSearch inboxId={props.inboxId} onPick={pick} />
    </PopPanel>
  );
}
