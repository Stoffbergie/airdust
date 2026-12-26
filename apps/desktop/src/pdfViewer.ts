import type * as Electron from "electron";

const VIEWER_ORIGIN = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
const COLOUR = /^[0-9a-f]{6}$/;
const COLOUR_NAMES = ["ground", "side", "line", "ink", "muted"] as const;

type ViewerColours = Readonly<Record<(typeof COLOUR_NAMES)[number], string>>;

/** The colours the app asks for after the # of the address of the file. */
function readColours(fileUrl: string): ViewerColours | undefined {
  const asked = new URLSearchParams(new URL(fileUrl).hash.slice(1));
  const colours = COLOUR_NAMES.map((name) => [name, asked.get(name) ?? ""] as const);
  if (!colours.every(([, colour]) => COLOUR.test(colour))) return undefined;
  return Object.fromEntries(colours) as ViewerColours;
}

/**
 * Runs in the viewer of Chromium before it shows anything. Leaves its toolbar out, gives it the
 * colours of the app, and tells the app which page is shown and when Escape is pressed.
 */
function buildViewerScript(
  { ground, side, line, ink, muted }: ViewerColours,
  appOrigin: string,
): string {
  const styles = {
    "pdf-viewer": `
      :host { --viewer-pdf-sidenav-width: 184px; }
      viewer-toolbar { display: none !important; }
      #sidenav-container { background: #${side}; border-color: #${line}; }
      #scroller { scrollbar-width: thin; scrollbar-color: #${muted}55 transparent; }`,
    "viewer-pdf-sidenav": `
      :host { background: #${side} !important; }`,
    "viewer-thumbnail-bar": `
      #thumbnails { padding: 8px 0 14px; scrollbar-width: none; }
      viewer-thumbnail { padding-top: 10px; }`,
    "viewer-thumbnail": `
      :host { color: #${muted}; font-size: 12px; outline: none; }
      #thumbnail { margin-bottom: 12px; border-radius: 2px; box-shadow: 0 0 0 1px #${line} !important; }
      :host([is-active]) #thumbnail { box-shadow: 0 0 0 5px #${side}, 0 0 0 7px #${ink} !important; }
      canvas, canvas:hover { opacity: 1 !important; }`,
  };
  return `(async () => {
    const tellApp = (message) => window.parent.parent.postMessage(message, ${JSON.stringify(appOrigin)});
    const styled = new WeakSet();
    const addStyle = (element, css) => {
      if (styled.has(element)) return;
      styled.add(element);
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      const root = element.shadowRoot;
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    };
    const afterUpdate = async (tag, act) => {
      const { prototype } = await customElements.whenDefined(tag);
      const { updated } = prototype;
      prototype.updated = function (changed) {
        updated.call(this, changed);
        act(this);
      };
      return prototype;
    };
    const viewer = await afterUpdate("pdf-viewer", (element) =>
      tellApp({ kind: "pdf-page", page: element.pageNo_, count: element.docLength_ }),
    );
    for (const [tag, css] of Object.entries(${JSON.stringify(styles)}))
      await afterUpdate(tag, (element) => addStyle(element, css));
    const { handleKeyEvent } = viewer;
    viewer.getBackgroundColor = () => 0xff${ground};
    viewer.handleKeyEvent = function (event) {
      if (event.key === "Escape") tellApp({ kind: "pdf-close" });
      else handleKeyEvent.call(this, event);
    };
    document.body.style.background = "#${ground}";
  })()`;
}

/** Gives the PDF viewer inside a window the look of the app. Without it the viewer keeps its own. */
export function dressPdfViewer(contents: Electron.WebContents, appUrl: string): void {
  const parsed = new URL(appUrl);
  const appOrigin = parsed.origin === "null" ? `${parsed.protocol}//${parsed.host}` : parsed.origin;
  const attachmentsPrefix = `${appOrigin}/api/attachments/`;
  contents.on("did-frame-navigate", (_event, url) => {
    if (!url.startsWith(VIEWER_ORIGIN)) return;
    const viewer = contents.mainFrame.framesInSubtree.find((frame) => frame.url === url);
    const fileUrl = viewer?.parent?.url ?? "";
    if (viewer === undefined || !fileUrl.startsWith(attachmentsPrefix)) return;
    const colours = readColours(fileUrl);
    if (colours === undefined) return;
    void viewer.executeJavaScript(buildViewerScript(colours, appOrigin)).catch(() => undefined);
  });
}
