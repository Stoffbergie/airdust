/** One problem worth interrupting for, with the step that resolves it when there is one. */
export interface WorkspaceProblem {
  readonly message: string;
  readonly fix?: { readonly label: string; readonly onSelect: () => void } | undefined;
}

/** Single quiet bar along the bottom of the window, drawn only while something needs attention. */
export function WorkspaceNotice({ problem }: { readonly problem: WorkspaceProblem | null }) {
  if (problem === null) return null;
  return (
    <div
      role="status"
      className="airdust-sheet-list col-span-full flex items-center justify-center gap-3 border-t border-hairline px-4 py-2 text-[12.5px] text-ink-secondary"
    >
      <span>{problem.message}</span>
      {problem.fix !== undefined && (
        <button
          type="button"
          onClick={problem.fix.onSelect}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          {problem.fix.label}
        </button>
      )}
    </div>
  );
}
