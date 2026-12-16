import { renderToStaticMarkup } from "react-dom/server";

import { HomePage } from "./pages/HomePage.tsx";
import { NotFoundPage } from "./pages/NotFoundPage.tsx";

export type SitePageFileName = "index.html" | "404.html";

export type SitePageStyles = Readonly<Record<SitePageFileName, string>>;

export type RenderedSitePages = Readonly<Record<SitePageFileName, string>>;

const STYLE_PLACEHOLDER = '<style data-airdust-css="1"></style>';

function renderDocument(markup: string, cssText: string): string {
  return `<!doctype html>${markup.replace(STYLE_PLACEHOLDER, () => `<style>${cssText}</style>`)}`;
}

/** Statically renders all Airdust marketing site routes to HTML strings with inlined CSS. */
export function renderSitePages(styles: SitePageStyles): RenderedSitePages {
  return {
    "index.html": renderDocument(renderToStaticMarkup(<HomePage />), styles["index.html"]),
    "404.html": renderDocument(renderToStaticMarkup(<NotFoundPage />), styles["404.html"]),
  };
}
