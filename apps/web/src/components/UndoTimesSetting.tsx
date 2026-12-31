import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import { AgentUndoSeconds, OwnUndoSeconds, type UndoTimes } from "@airdust/contracts";

import { showFailure } from "../lib/notices.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { StepSlider } from "./ui/step-slider.tsx";

interface UndoTimeRowProps<Seconds extends number> {
  readonly name: string;
  readonly detail: string;
  /** What Instant gives up. */
  readonly instantRisk: string;
  readonly steps: ReadonlyArray<Seconds>;
  readonly seconds: Seconds;
  readonly onChoose: (seconds: Seconds) => void;
}

function nameTime(seconds: number): string {
  if (seconds === 0) return "Instant";
  return seconds === 60 ? "1 min" : `${String(seconds)} s`;
}

function InstantMark({ risk }: { readonly risk: string }) {
  return (
    <IconTooltip label={risk}>
      <span className="flex items-center gap-1.5 text-overlap">
        <TriangleAlert size={14} strokeWidth={2.2} aria-hidden="true" />
        Instant
      </span>
    </IconTooltip>
  );
}

function UndoTimeRow<Seconds extends number>(props: UndoTimeRowProps<Seconds>) {
  const { name, instantRisk } = props;
  return (
    <SettingRow name={name} detail={props.detail}>
      <StepSlider
        ariaLabel={`Time to undo: ${name}`}
        steps={props.steps}
        value={props.seconds}
        nameStep={(step) => (step === 0 ? `Instant. ${instantRisk}` : nameTime(step))}
        renderStep={(step) => (step === 0 ? <InstantMark risk={instantRisk} /> : nameTime(step))}
        onChoose={props.onChoose}
      />
    </SettingRow>
  );
}

/** How long a message can be taken back before it goes out, down to not at all. */
export function UndoTimesSetting() {
  const [times, setTimes] = useState<UndoTimes>();
  useEffect(() => {
    void callDaemonRpc<UndoTimes>("undoTimes.get")
      .then(setTimes)
      .catch((err: unknown) => showFailure(err, "Could not read the time to undo"));
  }, []);
  if (times === undefined) return null;
  const choose = (who: keyof UndoTimes, seconds: number) => {
    setTimes({ ...times, [who]: seconds });
    void callDaemonRpc<UndoTimes>("undoTimes.set", { who, seconds }).catch((err: unknown) => {
      setTimes(times);
      showFailure(err, "Could not change the time to undo");
    });
  };
  return (
    <SettingGroup heading="Time to undo" note="How long a message waits before it goes out.">
      <UndoTimeRow
        name="What you send"
        detail="Chat messages wait 5 seconds at most."
        instantRisk="It goes out at once. You cannot take anything back."
        steps={OwnUndoSeconds.literals}
        seconds={times.own}
        onChoose={(seconds) => choose("own", seconds)}
      />
      <UndoTimeRow
        name="What an agent sends by itself"
        detail="Only agents that you let send without asking."
        instantRisk="Others get its message before you see it. You cannot stop it."
        steps={AgentUndoSeconds.literals}
        seconds={times.agents}
        onChoose={(seconds) => choose("agents", seconds)}
      />
    </SettingGroup>
  );
}
