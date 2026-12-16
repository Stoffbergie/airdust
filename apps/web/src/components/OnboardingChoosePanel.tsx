import type {
  SourceSetupId,
  SourceStatusSummary,
  SystemPermissionsState,
} from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";

interface OnboardingChoosePanelProps {
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly permissions: SystemPermissionsState;
  readonly onSelectStep: (step: SourceSetupId) => void;
  readonly onSkip: () => void;
}

const CORE_IDS = new Set<string>(["mail", "calendar", "teams"]);
const EXTRA_IDS = new Set<string>(["notes", "reminders", "slack"]);

function SourceRowList(props: {
  readonly items: ReadonlyArray<SourceStatusSummary>;
  readonly onSelectStep: (step: SourceSetupId) => void;
  readonly emphasize: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {props.items.map((src) => (
        <button
          key={src.id}
          type="button"
          onClick={() => props.onSelectStep(src.id)}
          className="flex w-full cursor-pointer items-center justify-between border-b border-hairline px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-surface-hover"
        >
          <span className="inline-flex min-w-0 items-baseline gap-2">
            <span
              className={`text-[14px] text-ink ${props.emphasize ? "font-semibold" : "font-medium"}`}
            >
              {src.name}
            </span>
            <span className="truncate text-[12px] text-ink-muted">{src.summary}</span>
          </span>
          <span className="shrink-0 text-[12.5px] font-semibold text-ink">
            {src.configured ? "Configure →" : "Set up →"}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Source picker panel populated exclusively from live `airdustd` source status summaries. */
export function OnboardingChoosePanel({
  sources,
  permissions,
  onSelectStep,
  onSkip,
}: OnboardingChoosePanelProps) {
  const coreSources = sources.filter((s) => CORE_IDS.has(s.id));
  const extraSources = sources.filter((s) => EXTRA_IDS.has(s.id));
  const needsPermissions =
    permissions.fullDiskAccess === "denied" || permissions.calendar === "denied";

  return (
    <SourceSetupShell stepIndex={1}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Set up your sources
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Choose which local accounts and apps on this Mac feed your Unified Inbox and Calendar.
      </p>

      {needsPermissions && (
        <div className="mb-4 flex items-center justify-between rounded-[10px] border border-hairline-strong bg-surface-selected px-3.5 py-2.5 text-[12.5px]">
          <span className="text-ink-secondary">
            Some macOS permissions still need to be granted to read local data.
          </span>
          <ActionButton tone="secondary" size="sm" onClick={() => onSelectStep("permissions")}>
            Permissions
          </ActionButton>
        </div>
      )}

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Core sources</div>
      <div className="mb-4">
        <SourceRowList items={coreSources} onSelectStep={onSelectStep} emphasize />
      </div>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Additional sources</div>
      <SourceRowList items={extraSources} onSelectStep={onSelectStep} emphasize={false} />

      <div className="mt-auto flex items-center justify-between pt-5">
        <ActionButton tone="ghost" size="md" onClick={onSkip}>
          Done for now
        </ActionButton>
        <ActionButton tone="primary" size="lg" onClick={() => onSelectStep("mail")}>
          Configure Apple Mail
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
