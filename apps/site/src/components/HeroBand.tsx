import {
  HERO_MOTES,
  HERO_PREVIEW_AVIF_SRCSET,
  HERO_PREVIEW_SIZES,
  HERO_PREVIEW_WEBP_SRCSET,
  RELEASES_URL,
  REPO_URL,
} from "../data/siteContent.ts";
import { DustField } from "./DustField.tsx";
import { Picture } from "./Picture.tsx";
import { SiteIcon } from "./SiteIcon.tsx";

export function HeroBand() {
  return (
    <section className="band-hero">
      <Picture
        avifSrcSet="/images/hero-sky-768.avif 768w, /images/hero-sky-1344.avif 1344w"
        webpSrcSet="/images/hero-sky-768.webp 768w, /images/hero-sky-1344.webp 1344w"
        fallbackSrc="/images/hero-sky.jpg"
        sizes="100vw"
        alt=""
        width={1344}
        height={756}
        loading="eager"
        fetchPriority="low"
        pictureClassName="band-bg-pic"
        className="band-bg-img band-bg-top"
      />
      <div className="hero-scrim" aria-hidden="true" />
      <div className="hero-rays" aria-hidden="true" />
      <DustField
        width={1440}
        height={720}
        motes={HERO_MOTES}
        className="hero-motes"
        blurId="moteBlur"
      />

      <div className="wrap">
        <header className="site-nav">
          <div className="brand-lockup">
            <span className="brand-icon brand-icon-lg">
              <Picture
                avifSrcSet="/images/icon-stone.avif"
                webpSrcSet="/images/icon-stone.webp"
                fallbackSrc="/images/icon-stone.jpg"
                alt="Airdust"
                width={28}
                height={28}
                loading="eager"
                className="brand-icon-img"
              />
            </span>
            <span className="display brand-name">Airdust</span>
          </div>

          <nav className="nav-links" aria-label="Primary">
            <a href="#inbox">Inbox</a>
            <a href="#agents">Agents</a>
            <a href="#calendar">Calendar</a>
            <a href="#privacy">Privacy</a>
          </nav>

          <div className="nav-actions">
            <a className="nav-gh" href={REPO_URL} rel="noopener noreferrer">
              <SiteIcon id="github" size={15} />
              <span>GitHub</span>
            </a>
            <a className="nav-dl" href={RELEASES_URL} rel="noopener noreferrer">
              <span>Download</span>
            </a>
          </div>
        </header>

        <div className="hero-copy">
          <h1 className="display hero-title">Clear the air.</h1>
          <p className="hero-sub">
            Mail, Teams, and Calendar in one calm Mac app. Plug in Claude or Codex for instant local
            answers across all three.
          </p>

          <div className="hero-ctas">
            <a className="hero-cta-primary" href={RELEASES_URL} rel="noopener noreferrer">
              <SiteIcon id="download" size={15} />
              <span>Download for Mac</span>
            </a>
            <a className="hero-cta-secondary" href="#inbox">
              <span>Explore the app</span>
              <span className="hero-arrow" aria-hidden="true">
                →
              </span>
            </a>
          </div>
        </div>
      </div>

      <div className="app-stage">
        <div className="app-light-graze" aria-hidden="true" />
        <Picture
          avifSrcSet={HERO_PREVIEW_AVIF_SRCSET}
          webpSrcSet={HERO_PREVIEW_WEBP_SRCSET}
          fallbackSrc="/images/app-preview.jpg"
          sizes={HERO_PREVIEW_SIZES}
          alt="Airdust macOS App showing unified inbox, channel sidebar, and email reading pane"
          width={1180}
          height={738}
          loading="eager"
          fetchPriority="high"
          className="app-stage-img"
        />
      </div>
    </section>
  );
}
