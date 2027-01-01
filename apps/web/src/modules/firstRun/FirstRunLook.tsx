import { DialogTitle } from "@ui-sdk/react/dialog";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import type { CSSProperties } from "react";

import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { APPEARANCES, THEMES } from "../settings/look.ts";
import { FirstRunAppPreview } from "./FirstRunAppPreview.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunLookProps {
  readonly ws: Workspace;
  readonly onContinue: () => void;
}

function SwatchHalf({ isDark }: { readonly isDark: boolean }) {
  return (
    <span className={`first-run-swatch-layer ${isDark ? "is-dark" : ""}`}>
      <i />
      <b />
      <u />
      <u />
      <em />
    </span>
  );
}

/** Step 7: lets the person pick one of five themes and light/dark appearance next to a live preview. */
export function FirstRunLook({ ws, onContinue }: FirstRunLookProps) {
  return (
    <>
      <section className="first-run-look-col">
        <DialogTitle className="first-run-title first-run-enter">Pick your look.</DialogTitle>
        <p
          className="first-run-subtitle first-run-enter"
          style={{ "--delay": "0.08s" } as CSSProperties}
        >
          It’s yours, so change it any time.
        </p>
        <div
          className="first-run-pick first-run-enter"
          style={{ "--delay": "0.16s" } as CSSProperties}
        >
          <RadioGroup
            aria-label="Theme"
            value={ws.look.theme}
            onValueChange={(next) => {
              if (next !== null) ws.setLook({ theme: next });
            }}
            className="first-run-theme-grid"
          >
            {THEMES.map((theme) => (
              <Radio
                key={theme.id}
                value={theme.id}
                className="first-run-theme-option airdust-no-drag"
              >
                <span className="first-run-swatch-ring">
                  <span
                    className="first-run-swatch"
                    data-swatch-theme={theme.id}
                    aria-hidden="true"
                  >
                    <SwatchHalf isDark={false} />
                    <SwatchHalf isDark />
                  </span>
                </span>
                <span className="first-run-theme-name">{theme.name}</span>
              </Radio>
            ))}
          </RadioGroup>
          <RadioGroup
            aria-label="Light or dark"
            value={ws.look.appearance}
            onValueChange={(next) => {
              if (next !== null) ws.setLook({ appearance: next });
            }}
            className="first-run-mode-seg"
          >
            {APPEARANCES.map((option) => (
              <Radio
                key={option.value}
                value={option.value}
                className="first-run-mode-option airdust-no-drag"
              >
                {option.label}
              </Radio>
            ))}
          </RadioGroup>
        </div>
        <div
          className="first-run-actions first-run-enter"
          style={{ "--delay": "0.24s" } as CSSProperties}
        >
          <FirstRunButton isMain onClick={onContinue}>
            Looks good
          </FirstRunButton>
        </div>
      </section>
      <FirstRunAppPreview ws={ws} variant="look" />
    </>
  );
}
