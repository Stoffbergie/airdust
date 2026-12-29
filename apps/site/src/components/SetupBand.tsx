import { FiveApps } from "./FiveApps.tsx";
import { TickIcon } from "./TickIcon.tsx";

interface DemoSwitchProps {
  readonly label: string;
}

function DemoSwitch({ label }: DemoSwitchProps) {
  return (
    <button
      type="button"
      className="flip"
      role="switch"
      aria-checked="false"
      aria-label={`${label}, only a demo`}
    >
      <i />
    </button>
  );
}

export function SetupBand() {
  return (
    <section className="wrap start" id="start">
      <h2>Before you start.</h2>
      <div className="setup">
        <div>
          <b>Your own apps</b>
          <div className="need">
            <FiveApps />
            <p>
              Signed in on your Mac. Only the ones you use, and leave WhatsApp running. Gmail in a
              browser, or Outlook? Sign in to it once in Apple Mail.
            </p>
          </div>
          <span className="ready">
            <TickIcon />
          </span>
        </div>
        <div>
          <b>Full Disk Access</b>
          <p>
            Your Mac keeps Mail, WhatsApp and Notes locked. This switch lets Airdust read them.{" "}
            <a href="#access">Why so much?</a>
          </p>
          <DemoSwitch label="Full Disk Access" />
        </div>
        <div>
          <b>Sending</b>
          <p>Off, until you turn it on. After that, Airdust sends only what you tell it to.</p>
          <DemoSwitch label="Sending" />
        </div>
      </div>
    </section>
  );
}
