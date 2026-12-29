import type { AppId } from "../data/people.ts";
import { AppIcon } from "./AppIcon.tsx";

const ALL_APPS: ReadonlyArray<AppId> = [
  "mail",
  "teams",
  "slack",
  "whatsapp",
  "calendar",
  "notes",
  "reminders",
];

export function OrbitBand() {
  return (
    <section className="around">
      <div className="sys" role="img" aria-label="Seven app icons circling the ball of dust">
        <canvas id="sys" />
        {ALL_APPS.map((app) => (
          <AppIcon key={app} app={app} />
        ))}
      </div>
      <div className="wrap">
        <h2>
          Same apps.
          <br />
          Zero new logins.
        </h2>
        <p className="lead">
          Keep Mail, Teams, Slack, WhatsApp, Calendar, Notes and Reminders just as they are. Airdust
          uses the sign‑ins already on your Mac. Gmail in a browser, or Outlook? Add it to Apple
          Mail once, and you’re set. Your messages never pass through a server of ours.
        </p>
        <p className="more-link">
          <a href="#start">What you need to start</a>
        </p>
      </div>
    </section>
  );
}
