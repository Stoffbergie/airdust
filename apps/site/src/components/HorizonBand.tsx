import { HORIZON_HOURS } from "../data/siteContent.ts";

function horizonTickClass(pct: number): string {
  if (pct === 0) {
    return "hz-tick hz-tick-start";
  }
  if (pct === 100) {
    return "hz-tick hz-tick-end";
  }
  return "hz-tick hz-tick-mid";
}

export function HorizonBand() {
  return (
    <section id="calendar" className="band-horizon">
      <input className="sr-toggle" id="site-prop" type="checkbox" />

      <div className="wrap text-center">
        <h2 className="display section-h2">See the overlap before you say yes.</h2>
        <p className="horizon-sub">
          Apple Calendar and Teams meetings on one horizon. Spot overlaps as invites arrive and
          propose a cleaner time without leaving your inbox.
        </p>
      </div>

      <div className="hz-stage">
        <div className="hz-baseline" aria-hidden="true" />

        <div className="wrap hz-canvas">
          <div className="hz-gridlines" aria-hidden="true">
            {HORIZON_HOURS.map((hour) => (
              <span
                key={hour.label}
                className={hour.pct === 25 ? "hz-gridline hz-gridline-strong" : "hz-gridline"}
                style={{ left: `${String(hour.pct)}%` }}
              />
            ))}
          </div>

          <div className="hz-clash-band" aria-hidden="true" />

          <div className="hz-now" aria-hidden="true">
            <span className="hz-now-dot" />
            <span className="hz-now-badge">09:48</span>
          </div>

          <div className="hz-ev hz-ev-muted hz-standup">
            <span className="hz-ev-label">Standup</span>
          </div>

          <div className="hz-open-slot">
            <span className="hz-open-label">Open 10:00</span>
          </div>

          <div className="hz-prop-pop">
            <div className="pop-before">
              <div>
                <div className="hz-pop-title">Architecture sync · 10:30 – 11:15</div>
                <div className="hz-pop-warn">Overlaps Dentist · 15 min</div>
              </div>
              <label htmlFor="site-prop" className="hz-pop-cta">
                Propose 10:00
              </label>
            </div>
            <div className="pop-after">
              <div>
                <div className="hz-pop-title">Proposed 10:00 – 10:45</div>
                <div className="hz-pop-ok">Overlap cleared · Dentist stays private</div>
              </div>
              <label htmlFor="site-prop" className="hz-pop-undo">
                Undo
              </label>
            </div>
          </div>

          <div className="hz-ev hz-ev-pending hz-arch">
            <span className="hz-ev-label hz-ev-tight">Architecture sync</span>
          </div>

          <div className="hz-ev hz-ev-personal hz-dentist">
            <span className="hz-ev-label">Dentist</span>
          </div>

          <div className="hz-ev hz-ev-work hz-runway">
            <span className="hz-ev-label hz-ev-tight">Runway</span>
          </div>

          <div className="hz-ev hz-ev-teams hz-crit">
            <span className="hz-ev-label hz-ev-tight">Crit</span>
          </div>

          <div className="hz-axis">
            {HORIZON_HOURS.map((hour) => (
              <span
                key={hour.label}
                className={horizonTickClass(hour.pct)}
                style={hour.pct === 100 ? undefined : { left: `${String(hour.pct)}%` }}
              >
                {hour.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
