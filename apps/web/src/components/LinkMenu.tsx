import { ExternalLink, Link } from "lucide-react";
import { useEffect, useState } from "react";

import { copyLink } from "../lib/copyLink.ts";
import type { PointedLink } from "../lib/desktopHost.ts";
import { dismissOpenMenus } from "../lib/dismissMenus.ts";
import { watchLinkMenus } from "../lib/linkMenu.ts";
import { readMailtoLink } from "../lib/mailtoLink.ts";
import { openLink } from "../lib/openLink.ts";
import { ContextMenu } from "./ui/context-menu.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";

const ICON = { size: 16, strokeWidth: 1.7 } as const;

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
    icon: <ExternalLink {...ICON} />,
    onSelect: () => openLink(href),
  };
  const copy: MenuEntry = {
    type: "item",
    id: "copy",
    label,
    icon: <Link {...ICON} />,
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
