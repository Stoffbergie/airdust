import { CheckIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../../lib/cn.ts";

export interface GateProgress {
  readonly steps: ReadonlyArray<string>;
  readonly current: string;
}

function segmentTone(stepId: string, current: string, steps: ReadonlyArray<string>): string {
  const currentIndex = steps.indexOf(current);
  const index = steps.indexOf(stepId);
  if (index === currentIndex) return "bg-fg";
  if (index < currentIndex) return "bg-muted";
  return "bg-hairline-strong";
}

/** Full-window warm-stone onboarding and blocker screen matching Teamdust's calm layout. */
export function GateScreen({
  title,
  lead,
  progress = null,
  children,
}: {
  readonly title: string;
  readonly lead?: string;
  readonly progress?: GateProgress | null;
  readonly children?: React.ReactNode;
}) {
  return (
    <div className="flex h-full items-center justify-center bg-ground px-6 app-drag">
      <div className="flex w-full max-w-[26rem] flex-col items-start app-no-drag" data-gate="">
        {progress !== null && progress.steps.length > 1 ? (
          <div className="mb-5.5 flex items-center gap-1.5" aria-hidden="true" data-gate-stepper="">
            {progress.steps.map((stepId) => (
              <span
                key={stepId}
                className={cn(
                  "h-0.5 w-6 rounded-full transition-colors duration-180 ease-(--ease-out-quick)",
                  segmentTone(stepId, progress.current, progress.steps),
                )}
              />
            ))}
          </div>
        ) : null}
        <h1 className="text-title text-balance text-fg">{title}</h1>
        {lead === undefined ? null : (
          <p className="mt-2 text-ui leading-[21px] text-pretty text-secondary">{lead}</p>
        )}
        {children}
      </div>
    </div>
  );
}

/** Hairline-bordered plate holding setup checklist rows. */
export function GatePlate({ children }: { readonly children: React.ReactNode }) {
  return (
    <div className="mt-5.5 w-full divide-y divide-panel-divider overflow-hidden rounded-popover border border-panel-border bg-panel">
      {children}
    </div>
  );
}

/** Single row inside a setup checklist plate. */
export function GateRow({ children }: { readonly children: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3 px-3.5 py-3">{children}</div>;
}

/** Monochrome rounded-square icon badge for a setup checklist item. */
export function GateItemIcon({ children }: { readonly children: React.ReactNode }) {
  return (
    <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-row bg-soft text-fg">
      {children}
    </span>
  );
}

/** Animated check indicator matching Maildust's gate checklist style. */
export function GateStatusCircle({
  done,
  label,
}: {
  readonly done: boolean;
  readonly label: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      data-checked={done ? "true" : "false"}
      className={cn(
        "inline-flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-[background-color,border-color,color] duration-150 ease-(--ease-out-quick)",
        done ? "border-fg bg-fg text-ground" : "border-icon/35 bg-transparent text-transparent",
      )}
    >
      <CheckIcon
        size={11}
        strokeWidth={2.2}
        aria-hidden="true"
        className={cn(
          "transition-[opacity,scale] duration-150 ease-(--ease-out-quick)",
          done ? "scale-100 opacity-100" : "scale-75 opacity-0",
        )}
      />
    </span>
  );
}
