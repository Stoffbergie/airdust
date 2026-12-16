import { AGENT_SCOPE_PANELS, SCOPE_MOTES, type ScopeRowData } from "../data/siteContent.ts";
import { DustField } from "./DustField.tsx";
import { SiteIcon } from "./SiteIcon.tsx";

function ScopeRowIcon({ row }: { readonly row: ScopeRowData }) {
  const cls = row.dimmedIcon ? "scope-ico scope-ico-dim" : "scope-ico";
  if (row.icon === "teams") {
    return <SiteIcon id="teams" size={16} className={cls} />;
  }
  if (row.icon === "calendar") {
    return <SiteIcon id="calendar" size={18} className={`${cls} cal-icon-18`} />;
  }
  if (row.icon === "personal") {
    return <SiteIcon id="user" size={16} className="scope-ico scope-ico-muted" />;
  }
  return <SiteIcon id="briefcase" size={16} className={cls} />;
}

function ScopeRow({ row }: { readonly row: ScopeRowData }) {
  if (row.locked) {
    return (
      <div className="scope-row locked">
        <div className="scope-row-left">
          <ScopeRowIcon row={row} />
          <div className="scope-row-labels">
            <span className="row-title row-title-locked">{row.title}</span>
            <span className="scope-row-kind">{row.kind}</span>
          </div>
        </div>
        <span className="scope-private">Private</span>
      </div>
    );
  }
  return (
    <div className="scope-row">
      <div className="scope-row-left">
        <ScopeRowIcon row={row} />
        <div className="scope-row-labels">
          <span className="row-title">{row.title}</span>
          <span className="scope-row-kind">{row.kind}</span>
        </div>
      </div>
      <div className="scope-row-right">
        <span className={row.strongOn ? "row-status-on row-status-strong" : "row-status-on"}>
          {row.onLabel}
        </span>
        <span className="row-status-off">Off</span>
        <label className="site-sw">
          <input type="checkbox" aria-label={row.ariaLabel} defaultChecked={row.checked} />
          <span className="site-sw-track" />
        </label>
      </div>
    </div>
  );
}

export function AgentScopeBand() {
  return (
    <section id="agents" className="band-scope">
      <div className="scope-wash" aria-hidden="true" />
      <DustField width={1440} height={580} motes={SCOPE_MOTES} className="scope-motes" />

      <div className="wrap split-scope">
        <div>
          <h2 className="display scope-h2">Each agent sees only what you switch on.</h2>
          <p className="scope-sub">
            Pick the exact accounts Claude Desktop, Codex, or any local assistant can read. Anything
            left off is invisible to it, and nothing ever sends without your approval.
          </p>

          <div className="scope-pillars">
            <div>
              <SiteIcon id="touchid" size={17} className="pillar-ico" />
              <div className="scope-pillar-title">Touch ID</div>
              <div className="scope-pillar-sub">Approve every grant</div>
            </div>
            <div>
              <SiteIcon id="lock" size={17} className="pillar-ico" />
              <div className="scope-pillar-title">Private by default</div>
              <div className="scope-pillar-sub">Personal stays off</div>
            </div>
            <div>
              <SiteIcon id="pen" size={17} className="pillar-ico" />
              <div className="scope-pillar-title">Drafts only</div>
              <div className="scope-pillar-sub">Nothing auto-sends</div>
            </div>
          </div>
        </div>

        <div>
          <input
            className="sr-toggle"
            id="ag-inbox"
            name="site-agent"
            type="radio"
            defaultChecked
          />
          <input className="sr-toggle" id="ag-research" name="site-agent" type="radio" />
          <input className="sr-toggle" id="ag-cal" name="site-agent" type="radio" />

          <div className="scope-sheet">
            <div className="scope-tabs">
              <div className="scope-tab-group">
                {AGENT_SCOPE_PANELS.map((panel) => (
                  <label key={panel.id} htmlFor={`ag-${panel.id}`} className="scope-tab">
                    {panel.tabLabel}
                  </label>
                ))}
              </div>
              <span className="scope-cap-wrap">
                {AGENT_SCOPE_PANELS.map((panel) => (
                  <span key={panel.id} className={`agent-cap cap-${panel.id}`}>
                    {panel.client}
                  </span>
                ))}
              </span>
            </div>

            {AGENT_SCOPE_PANELS.map((panel) => (
              <div key={panel.id} className={`scope-panel panel-${panel.id}`}>
                {panel.rows.map((row) => (
                  <ScopeRow key={row.title} row={row} />
                ))}
              </div>
            ))}

            <div className="scope-foot">
              <span>Never sends messages or invites without approval</span>
              <a href="#privacy" className="scope-foot-link">
                How local permissions work →
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
