import { useEffect, useState } from "react";

import { dismissOpenMenus } from "../../ui/behaviour/dismissMenus.ts";
import { Icon } from "../../ui/icons/icon.tsx";
import { ContextMenu } from "../../ui/popups/context-menu.tsx";
import type { MenuEntry } from "../../ui/popups/menu-entry.tsx";
import type { PointedLink } from "../../window/desktopHost.ts";
import { copyLink } from "./copyLink.ts";
import { watchLinkMenus } from "./linkMenu.ts";
import { readMailtoLink } from "./mailtoLink.ts";
import { openLink } from "./openLink.ts";

const PHONE = /^tel:/i;

/** Names what is copied from a link: a phone number, the address of a person, or that of a page. */
function describeCopy(href: string): { readonly label: string; readonly text: string } {
  if (PHONE.test(href)) return { label: "Copy phone number", text: href.replace(PHONE, "") };
  const email = readMailtoLink(href);
  if (email === undefined || email.target === "") return { label: "Copy link", text: href };
  return { label: "Copy email address", text: email.target };
}

/** The menu of a right click on a link, in a message, a mail or a note. */
export function LinkMenu() {
  const [link, setLink] = useState<PointedLink>();
  useEffect(
    () =>
      watchLinkMenus((pointed) => {
        dismissOpenMenus();
        setLink(pointed);
      }),
    [],
  );
  if (link === undefined) return null;
  const { href, x, y } = link;
  const { label, text } = describeCopy(href);
  const open: MenuEntry = {
    type: "item",
    id: "open",
    label: "Open link",
    icon: <Icon name="open" />,
    onSelect: () => openLink(href),
  };
  const copy: MenuEntry = {
    type: "item",
    id: "copy",
    label,
    icon: <Icon name="link" />,
    onSelect: () => void copyLink(text),
  };
  return (
    <ContextMenu
      key={`${href} ${String(x)} ${String(y)}`}
      x={x}
      y={y}
      ariaLabel="Link"
      items={PHONE.test(href) ? [copy] : [open, copy]}
      onClose={() => setLink(undefined)}
    />
  );
}
