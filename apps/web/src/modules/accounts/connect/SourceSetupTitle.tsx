import { SourceBrandIcon } from "../../../ui/icons/source-brand-icon.tsx";
import type { ConfiguredSourceId } from "../../../workspace/workspaceTypes.ts";

/** Names the app a setup panel is about, next to its icon. */
export function SourceSetupTitle(props: {
  readonly source: ConfiguredSourceId;
  readonly children: string;
}) {
  return (
    <div className="mb-2 flex items-center gap-3">
      <SourceBrandIcon kind={props.source} size={32} />
      <h1 className="text-[22px] leading-[28px] font-semibold tracking-[-0.025em] text-ink">
        {props.children}
      </h1>
    </div>
  );
}
