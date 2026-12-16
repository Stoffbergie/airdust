import { DUSK_MOTES, RELEASES_URL, REPO_URL } from "../data/siteContent.ts";
import { DustField } from "./DustField.tsx";
import { Picture } from "./Picture.tsx";
import { SiteIcon } from "./SiteIcon.tsx";

export function DuskFooterBand() {
  return (
    <footer id="download" className="band-dusk">
      <Picture
        avifSrcSet="/images/dusk-sky-768.avif 768w, /images/dusk-sky-1344.avif 1344w"
        webpSrcSet="/images/dusk-sky-768.webp 768w, /images/dusk-sky-1344.webp 1344w"
        fallbackSrc="/images/dusk-sky.jpg"
        sizes="100vw"
        alt=""
        width={1344}
        height={756}
        pictureClassName="band-bg-pic"
        className="band-bg-img band-bg-bottom"
      />
      <div className="dusk-scrim" aria-hidden="true" />
      <DustField width={1440} height={440} motes={DUSK_MOTES} className="dusk-motes" />

      <div className="wrap text-center">
        <h2 className="display dusk-title">Breathe out.</h2>
        <p className="dusk-sub">Same accounts. Quieter day.</p>
        <div className="dusk-cta-wrap">
          <a className="hero-cta-primary dusk-cta" href={RELEASES_URL} rel="noopener noreferrer">
            <SiteIcon id="download" size={15} />
            <span>Download for Mac</span>
          </a>
        </div>

        <div className="footer-bar">
          <div className="footer-brand">
            <span className="brand-icon brand-icon-sm">
              <Picture
                avifSrcSet="/images/icon-stone.avif"
                webpSrcSet="/images/icon-stone.webp"
                fallbackSrc="/images/icon-stone.jpg"
                alt="Airdust"
                width={22}
                height={22}
                className="brand-icon-img"
              />
            </span>
            <span>Airdust</span>
            <span className="footer-tagline">· Made for Mac</span>
          </div>
          <div className="footer-links">
            <a href={REPO_URL} rel="noopener noreferrer">
              GitHub
            </a>
            <a href="#privacy">Privacy</a>
            <a href={RELEASES_URL} rel="noopener noreferrer">
              Release notes
            </a>
            <a href={RELEASES_URL} rel="noopener noreferrer" className="footer-dl">
              Download
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
