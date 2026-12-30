const LINK_MENU_EVENT = "airdust:link-menu";
/** Windows that are drawn over every menu, so one would open unseen behind them. */
const OVER_MENUS = "[popover]";
const HAS_MENU = /^(?:https?|mailto|tel):/i;

/** In a text whose spelling is checked, a right click is for the word and not for its link. */
function isInCheckedText(link: Element): boolean {
  return link instanceof HTMLElement && link.isContentEditable && link.spellcheck;
}

/** A link that was right-clicked, and where in the window. */
export interface PointedLink {
  readonly href: string;
  readonly x: number;
  readonly y: number;
}

/** Asks for the menu of a link. False for one that leads nowhere outside its own page. */
export function openLinkMenu(link: PointedLink): boolean {
  if (!HAS_MENU.test(link.href)) return false;
  window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail: link }));
  return true;
}

/** Calls back for a right click on a link in a message, a note or a mail. */
export function watchLinkMenus(onOpen: (link: PointedLink) => void): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  window.addEventListener(
    LINK_MENU_EVENT,
    (event) => onOpen((event as CustomEvent<PointedLink>).detail),
    { signal },
  );
  window.addEventListener(
    "contextmenu",
    (event) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link === null || event.defaultPrevented || link.closest(OVER_MENUS) !== null) return;
      if (isInCheckedText(link)) return;
      const href = link.getAttribute("href") ?? "";
      if (openLinkMenu({ href, x: event.clientX, y: event.clientY })) event.preventDefault();
    },
    { signal },
  );
  return () => listening.abort();
}
