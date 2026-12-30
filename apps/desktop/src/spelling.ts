import * as Electron from "electron";

/**
 * Offers corrections on a right click on a misspelled word. The menu is that of the system, because
 * it opens over every dialog and leaves the cursor in the text, where the word is replaced.
 */
export function offerCorrections(contents: Electron.WebContents): void {
  contents.on("context-menu", (_event, { isEditable, misspelledWord, dictionarySuggestions }) => {
    if (!isEditable || misspelledWord === "") return;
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
    menu.popup();
  });
}
