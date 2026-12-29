import type { ReactNode } from "react";

interface SiteLayoutProps {
  readonly title: string;
  readonly description: string;
  readonly canonicalUrl?: string;
  /** Address of the page's script. Pages without one are plain HTML. */
  readonly script?: string;
  readonly children: ReactNode;
}

export function SiteLayout({
  title,
  description,
  canonicalUrl,
  script,
  children,
}: SiteLayoutProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta name="color-scheme" content="dark" />
        <meta name="theme-color" content="#000000" />
        {canonicalUrl !== undefined && <link rel="canonical" href={canonicalUrl} />}
        <link rel="icon" type="image/avif" href="/images/icon-dust.avif" />
        <link rel="icon" type="image/x-icon" href="/favicon.ico?v=2" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Airdust" />
        {canonicalUrl !== undefined && <meta property="og:url" content={canonicalUrl} />}
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:image" content="https://airdust.stoff.dev/images/share.jpg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
        <link
          rel="preload"
          as="font"
          type="font/woff2"
          href="/fonts/hanken-grotesk-latin-wght-normal.woff2"
          crossOrigin="anonymous"
        />
        <style data-airdust-css="1" />
        {script !== undefined && <script type="module" src={script} />}
      </head>
      <body>{children}</body>
    </html>
  );
}
