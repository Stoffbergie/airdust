import { isDesktopHost, type PointedLink, watchDraftLinks } from "./desktopHost.ts";

const LINK_MENU_EVENT = "airdust:link-menu";
/** Windows that are drawn over every menu, so one would open unseen behind them. */
const OVER_MENUS = "[popover]";
const HAS_MENU = /^(?:https?|mailto|tel):/i;

/** The desktop app looks at the spelling first there, and then asks for the menu of the link. */
function isInCheckedText(link: Element): boolean {
  return link instanceof HTMLElement && link.isContentEditable && link.spellcheck;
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
      if (isDesktopHost() && isInCheckedText(link)) return;
      const href = link.getAttribute("href") ?? "";
      if (openLinkMenu({ href, x: event.clientX, y: event.clientY })) event.preventDefault();
    },
    { signal },
  );
  const stopWatchingDrafts = watchDraftLinks((link) => {
    const dialog = document.activeElement?.closest(OVER_MENUS) ?? null;
    if (dialog === null) openLinkMenu(link);
  });
  signal.addEventListener("abort", stopWatchingDrafts);
  return () => listening.abort();
}
