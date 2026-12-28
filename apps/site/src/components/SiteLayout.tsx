import type { ReactNode } from "react";

import { HERO_PREVIEW_AVIF_SRCSET, HERO_PREVIEW_SIZES } from "../data/siteContent.ts";

interface SiteLayoutProps {
  readonly title: string;
  readonly description: string;
  readonly canonicalUrl?: string;
  readonly preloadHero?: boolean;
  readonly children: ReactNode;
}

export function SiteLayout({
  title,
  description,
  canonicalUrl,
  preloadHero = false,
  children,
}: SiteLayoutProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta name="color-scheme" content="light" />
        <meta name="theme-color" content="#1c296c" />
        {canonicalUrl !== undefined && <link rel="canonical" href={canonicalUrl} />}
        <link rel="icon" type="image/avif" href="/images/icon-dust.avif" />
        <link rel="icon" type="image/x-icon" href="/favicon.ico?v=2" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Airdust" />
        {canonicalUrl !== undefined && <meta property="og:url" content={canonicalUrl} />}
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:image" content="https://airdust.stoff.dev/images/app-preview.jpg" />
        <link rel="dns-prefetch" href="https://github.com" />
        {preloadHero && (
          <link
            rel="preload"
            as="image"
            type="image/avif"
            imageSrcSet={HERO_PREVIEW_AVIF_SRCSET}
            imageSizes={HERO_PREVIEW_SIZES}
            fetchPriority="high"
          />
        )}
        <link
          rel="preload"
          as="font"
          type="font/woff2"
          href="/fonts/hanken-grotesk-latin-wght-normal.woff2"
          crossOrigin="anonymous"
        />
        {preloadHero && (
          <link
            rel="preload"
            as="font"
            type="font/woff2"
            href="/fonts/bricolage-grotesque-latin-opsz-normal.woff2"
            crossOrigin="anonymous"
          />
        )}
        <style data-airdust-css="1" />
      </head>
      <body>{children}</body>
    </html>
  );
}
