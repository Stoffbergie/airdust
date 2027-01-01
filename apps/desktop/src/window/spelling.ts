import * as Electron from "electron";

/** Has the window open its own menu for a link in a draft, where no word needs a correction. */
function offerLinkMenu(contents: Electron.WebContents, params: Electron.ContextMenuParams): void {
  const zoom = contents.getZoomFactor();
  contents.send("airdust:draft-link-pointed", {
    href: params.linkURL,
    x: params.x / zoom,
    y: params.y / zoom,
  });
}

/**
 * Offers corrections on a right click on a misspelled word. The menu is that of the system, because
 * it opens over every dialog and leaves the cursor in the text, where the word is replaced.
 */
export function offerCorrections(window: Electron.BrowserWindow): void {
  const contents = window.webContents;
  contents.on("context-menu", (_event, params) => {
    const { isEditable, misspelledWord, dictionarySuggestions } = params;
    if (!isEditable) return;
    if (misspelledWord === "") {
      if (params.linkURL !== "") offerLinkMenu(contents, params);
      return;
    }
    const menu = new Electron.Menu();
    for (const suggestion of dictionarySuggestions) {
      menu.append(
        new Electron.MenuItem({
          label: suggestion,
          click: () => contents.replaceMisspelling(suggestion),
        }),
      );
    }
    if (dictionarySuggestions.length > 0) {
      menu.append(new Electron.MenuItem({ type: "separator" }));
    }
    menu.append(
      new Electron.MenuItem({
        label: "Learn Spelling",
        click: () => contents.session.addWordToSpellCheckerDictionary(misspelledWord),
      }),
    );
    menu.popup({ window, x: params.x, y: params.y, sourceType: params.menuSourceType });
  });
}
