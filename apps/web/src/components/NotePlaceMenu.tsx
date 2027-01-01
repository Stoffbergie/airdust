import { movePage } from "../lib/notes/noteActions.ts";
import type { PagePlace } from "../lib/notes/pageTree.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { Icon } from "./ui/icon.tsx";
import { PopMenu } from "./ui/pop-menu.tsx";

interface NotePlaceMenuProps {
  readonly noteId: string;
  readonly place: PagePlace;
}

/** Puts a page inside another one or takes it out again, also with the keyboard. */
export function NotePlaceMenu({ noteId, place }: NotePlaceMenuProps) {
  if (place.targets.length === 0) return null;
  const parentId = place.path.at(-1)?.id;
  return (
    <PopMenu
      label="Put inside"
      trigger={
        <IconButton label="Put inside another page">
          <Icon name="folder" />
        </IconButton>
      }
      items={[
        {
          type: "item",
          id: "top",
          label: "Not inside a page",
          isChosen: parentId === undefined,
          onSelect: () => movePage(noteId, undefined),
        },
        { type: "separator", id: "pages" },
        ...place.targets.map(({ id, title, parentId: outerId }) => ({
          type: "item" as const,
          id,
          label: title || "New note",
          note: place.targets.find((target) => target.id === outerId)?.title,
          isChosen: id === parentId,
          onSelect: () => movePage(noteId, id),
        })),
      ]}
    />
  );
}
