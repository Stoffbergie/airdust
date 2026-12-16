import { PAPER_MOTES } from "../data/siteContent.ts";
import { DustField } from "./DustField.tsx";
import { Picture } from "./Picture.tsx";
import { SiteIcon } from "./SiteIcon.tsx";

function SettlingDissolveCard() {
  return (
    <div className="settle-dissolve-wrap">
      <div className="settle-dissolve-card" aria-hidden="true">
        <div className="row-left">
          <Picture
            avifSrcSet="/images/avatar-annelie.avif"
            webpSrcSet="/images/avatar-annelie.webp"
            fallbackSrc="/images/avatar-annelie.jpg"
            alt=""
            width={34}
            height={34}
            className="avatar-34"
          />
          <div>
            <div className="row-sender">Annelie Kruger</div>
            <div className="row-snippet">Q4 board deck: runway table updated</div>
          </div>
        </div>
      </div>
      <DustField
        width={360}
        height={120}
        motes={PAPER_MOTES}
        className="paper-motes"
        blurId="paperMoteBlur"
        blurDeviation={1.4}
      />
    </div>
  );
}

function InboxQueueCard() {
  return (
    <div className="inbox-card">
      <div className="settle-row settle-row-active">
        <div className="row-left">
          <span className="emblem-launch emblem-34" aria-hidden="true" />
          <div className="min-w-0">
            <div className="row-sender">product-launch</div>
            <div className="row-snippet row-snippet-strong">
              Thabo: @Dirk notarized build is up, ready for a sanity check
            </div>
          </div>
        </div>
        <span className="row-time">09:39</span>
      </div>

      <div className="settle-row">
        <div className="row-left">
          <SiteIcon id="calendar" size={36} className="cal-icon-36" />
          <div className="min-w-0">
            <div className="row-sender">Architecture sync</div>
            <div className="row-snippet">10:30 – 11:15 · Joris Verhoeven</div>
          </div>
        </div>
        <span className="row-overlap">overlaps 11:00</span>
      </div>

      <div className="settle-row">
        <div className="row-left">
          <span className="avatar-badge-wrap">
            <Picture
              avifSrcSet="/images/avatar-daniel.avif"
              webpSrcSet="/images/avatar-daniel.webp"
              fallbackSrc="/images/avatar-daniel.jpg"
              alt="Daniel Kessler"
              width={34}
              height={34}
              className="avatar-34"
            />
            <span className="avatar-agent-dot" aria-hidden="true">
              <SiteIcon id="claude" size={10} />
            </span>
          </span>
          <div className="min-w-0">
            <div className="row-sender-muted">
              <strong className="row-draft-lead">Draft</strong> Daniel Kessler
            </div>
            <div className="row-snippet">Renewal redlines · §4.2</div>
          </div>
        </div>
        <span className="row-time-icon">
          <SiteIcon id="pen" size={13} />
          <span>08:52</span>
        </span>
      </div>

      <div className="settle-row">
        <div className="row-left">
          <Picture
            avifSrcSet="/images/avatar-sanne.avif"
            webpSrcSet="/images/avatar-sanne.webp"
            fallbackSrc="/images/avatar-sanne.jpg"
            alt="Sanne Hoekstra"
            width={34}
            height={34}
            className="avatar-34"
          />
          <div className="min-w-0">
            <div className="row-sender-muted">Sanne Hoekstra</div>
            <div className="row-snippet">Launch week checklist and website copy</div>
          </div>
        </div>
        <span className="row-time">Yesterday</span>
      </div>
    </div>
  );
}

export function InboxListBand() {
  return (
    <section id="inbox" className="band-paper">
      <div className="wrap split-5-7">
        <div>
          <h2 className="display section-h2">
            Three inboxes.
            <br />
            One quiet list.
          </h2>
          <p className="section-lead">
            Email, Teams messages, and calendar invites land in one queue, in the order they need
            you. Reply where you are. Settle it, and it clears from your inbox while staying
            searchable.
          </p>
        </div>

        <div className="inbox-demo">
          <SettlingDissolveCard />
          <InboxQueueCard />
        </div>
      </div>
    </section>
  );
}
