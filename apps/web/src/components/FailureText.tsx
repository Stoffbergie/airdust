import type { FailureNotice } from "../lib/notices.ts";

/** What went wrong, with Report after it when Airdust did not foresee it. */
export function FailureText({ notice }: { readonly notice: FailureNotice }) {
  const { text, report } = notice;
  return (
    <>
      {text}
      {report !== undefined && (
        <button
          type="button"
          data-notice-action
          onClick={report}
          className="ml-2.5 cursor-pointer font-semibold text-(--first-run-ink,var(--ink)) hover:underline"
        >
          Report
        </button>
      )}
    </>
  );
}
