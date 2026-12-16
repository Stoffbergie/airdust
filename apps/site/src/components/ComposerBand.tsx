import { SiteIcon } from "./SiteIcon.tsx";

function ComposeToolbarIcons() {
  return (
    <div className="comp-tools" aria-hidden="true">
      <span className="comp-tool comp-tool-bold">B</span>
      <span className="comp-tool comp-tool-italic">I</span>
      <span className="comp-tool">
        <SiteIcon id="list" size={14} />
      </span>
      <span className="comp-tool">
        <SiteIcon id="code" size={14} />
      </span>
      <span className="comp-tool">
        <SiteIcon id="link" size={14} />
      </span>
      <span className="comp-tool-sep" />
      <span className="comp-tool">
        <SiteIcon id="paperclip" size={14} />
      </span>
    </div>
  );
}

function AttachmentPill({ name, size }: { readonly name: string; readonly size: string }) {
  return (
    <span className="comp-att">
      <SiteIcon id="doc" size={13} className="comp-att-ico" />
      <span className="comp-att-name">{name}</span>
      <span className="comp-att-size">{size}</span>
    </span>
  );
}

function SendAction({ label }: { readonly label: string }) {
  return (
    <span className="comp-send" aria-hidden="true">
      <SiteIcon id="send" size={13} />
      <span>{label}</span>
    </span>
  );
}

function EmailComposePanel() {
  return (
    <div className="comp-panel cp-mail">
      <div className="comp-meta">
        <div className="comp-to">
          <span className="comp-muted">To</span>
          <span className="comp-strong">Annelie Kruger</span>
          <span className="comp-faint">· Cc Sanne Hoekstra</span>
        </div>
        <span className="comp-account">dirk@tidewell.co</span>
      </div>
      <div className="comp-body">
        <p className="comp-p">
          Updated <strong>slide 6</strong> looks solid. Two quick notes before Thursday’s board
          call:
        </p>
        <ul className="comp-list">
          <li>
            Q4 infra savings reconcile cleanly with the <em>October ledger</em>
          </li>
          <li>Attached the runway notes alongside the final deck</li>
        </ul>
      </div>
      <div className="comp-foot">
        <div className="comp-atts">
          <AttachmentPill name="Q4-board-deck-v4.pdf" size="1.8 MB" />
          <AttachmentPill name="runway-notes.xlsx" size="94 KB" />
          <span className="comp-attach-more">+ Attach</span>
        </div>
        <SendAction label="Send" />
      </div>
    </div>
  );
}

function TeamsComposePanel() {
  return (
    <div className="comp-panel cp-teams">
      <div className="comp-meta">
        <div className="comp-to">
          <span className="emblem-launch emblem-18" aria-hidden="true" />
          <span className="comp-strong">product-launch</span>
          <span className="comp-faint">· Reply to Thabo Mokoena</span>
        </div>
        <span className="comp-account">Tidewell Teams</span>
      </div>
      <div className="comp-body">
        <p className="comp-p">
          Just ran the notarized DMG on M3: <strong>cold start hit 180ms</strong> and Gatekeeper
          verified cleanly.
        </p>
        <div className="comp-code">spctl --assess --type exec Airdust.app # accepted</div>
      </div>
      <div className="comp-foot">
        <div className="comp-atts">
          <AttachmentPill name="dmg-smoke-check.txt" size="4 KB" />
          <span className="comp-attach-more">+ Attach</span>
        </div>
        <SendAction label="Send reply" />
      </div>
    </div>
  );
}

function DraftComposePanel() {
  return (
    <div className="comp-panel cp-draft">
      <div className="comp-meta">
        <div className="comp-to">
          <SiteIcon id="claude" size={14} className="shrink-0" />
          <span className="comp-strong">Inbox assistant</span>
          <span className="comp-faint">· Draft to Daniel Kessler</span>
        </div>
        <span className="comp-ref">airdust:draft/dk-42</span>
      </div>
      <div className="comp-body">
        <p className="comp-p-tight">
          Thanks for turning the redlines around so quickly. We’re aligned on:
        </p>
        <ul className="comp-list">
          <li>
            <strong>12-month liability cap</strong> in section 4.2
            <span className="comp-cite">1</span>
          </li>
          <li>
            <strong>30-day notice period</strong> in section 6.1
            <span className="comp-cite">2</span>
          </li>
        </ul>
      </div>
      <div className="comp-foot">
        <div className="comp-atts">
          <AttachmentPill name="Tidewell-MSA-redlines-v2.pdf" size="412 KB" />
          <span className="comp-attach-more">+ Attach</span>
        </div>
        <SendAction label="Approve & send" />
      </div>
    </div>
  );
}

export function ComposerBand() {
  return (
    <div className="split-compose">
      <div>
        <h2 className="display compose-h2">
          One composer.
          <br />
          Every channel.
        </h2>
        <p className="compose-sub">
          Write with rich formatting, lists, inline code, and drag-and-drop attachments across
          email, Teams, and agent drafts. Same editor and shortcuts everywhere.
        </p>
        <div className="compose-hints">
          <span>Rich text &amp; Markdown</span>
          <span aria-hidden="true">·</span>
          <span>Drag-and-drop files</span>
          <span aria-hidden="true">·</span>
          <span>⌘↵ to send</span>
        </div>
      </div>

      <div>
        <input className="sr-toggle" id="cmp-mail" name="site-comp" type="radio" defaultChecked />
        <input className="sr-toggle" id="cmp-teams" name="site-comp" type="radio" />
        <input className="sr-toggle" id="cmp-draft" name="site-comp" type="radio" />

        <div className="comp-card">
          <div className="comp-bar">
            <div className="comp-tabs">
              <label htmlFor="cmp-mail" className="comp-tab">
                Email
              </label>
              <label htmlFor="cmp-teams" className="comp-tab">
                Teams
              </label>
              <label htmlFor="cmp-draft" className="comp-tab">
                Agent draft
              </label>
            </div>
            <ComposeToolbarIcons />
          </div>

          <EmailComposePanel />
          <TeamsComposePanel />
          <DraftComposePanel />
        </div>
      </div>
    </div>
  );
}
