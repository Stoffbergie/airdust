import type { ReactNode } from "react";

interface EmptyStateProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly actions?: ReactNode | undefined;
  readonly prominent?: boolean | undefined;
}

/** Consistent shadcn-style empty state with framed icon, title, subtitle, and actions. */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  prominent = false,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-8 py-12 text-center">
      <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-[12px] border border-hairline bg-surface-subtle text-ink-muted shadow-[var(--shadow-chip)]">
        {icon}
      </div>
      <div
        className={
          prominent
            ? "font-display text-[36px] leading-[40px] font-bold tracking-[-0.025em] text-ink"
            : "text-[16px] leading-6 font-semibold tracking-[-0.015em] text-ink"
        }
      >
        {title}
      </div>
      <p className="mt-1.5 max-w-[38ch] text-[13px] leading-5 text-ink-muted">{description}</p>
      {actions !== undefined && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      )}
    </div>
  );
}
