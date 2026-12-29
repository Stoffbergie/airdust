import { DOWNLOAD_URL } from "../data/links.ts";
import { DownloadLink } from "./DownloadLink.tsx";
import { FiveApps } from "./FiveApps.tsx";

export function HeroBand() {
  return (
    <div className="hero" id="top">
      <header className="wrap head">
        <a className="brand" href="#top">
          <img src="/images/logo.svg" alt="" width={32} height={32} fetchPriority="low" />
          Airdust
        </a>
        <nav className="nav" aria-label="Main">
          <a className="txt" href="#questions">
            Questions
          </a>
          <a className="btn small get" href={DOWNLOAD_URL}>
            <span className="on-mac">Download</span>
            <span className="on-phone">Send link</span>
          </a>
        </nav>
      </header>
      <canvas id="earth" role="img" aria-label="A turning ball made of white specks of dust" />
      <div className="wrap copy">
        <h1>
          All of it,
          <br />
          gathered.
        </h1>
        <div className="side">
          <FiveApps loading="eager" />
          <p>
            <b>Stop opening five apps to see who needs you.</b>{" "}
            <span className="on-mac">
              Airdust puts Apple Mail, Teams, Slack, WhatsApp and your calendar in one inbox. It
              uses the apps already signed in on your Mac, so there’s no new login.
            </span>
            <span className="on-phone">
              Apple Mail, Teams, Slack, WhatsApp and your calendar in one inbox on your Mac. No new
              login.
            </span>
          </p>
          <div className="go">
            <DownloadLink />
          </div>
        </div>
      </div>
    </div>
  );
}
