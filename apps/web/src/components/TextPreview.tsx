import { useMemo } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { cutText, readTable } from "../lib/fileText.ts";
import { useFileText, useShowFailure } from "../lib/shownFiles.ts";
import { PreviewNote } from "./ui/preview-note.tsx";

const CUT_NOTE = "px-5 py-4 text-[13px] text-ink-muted";

function Table({ text }: { readonly text: string }) {
  const { rows, isCut } = useMemo(() => readTable(text), [text]);
  const [head = [], ...body] = rows;
  return (
    <>
      <table className="w-max min-w-full border-separate border-spacing-0 text-[13px] leading-5 tabular-nums">
        <thead>
          <tr>
            {head.map(({ at, text: name }) => (
              <th
                key={at}
                scope="col"
                className="sticky top-0 max-w-[420px] border-b border-hairline-strong bg-[var(--sheet-canvas)] px-3 py-2 text-left font-semibold whitespace-pre-wrap first:pl-5"
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((cells) => (
            <tr key={cells[0]?.at} className="hover:bg-ink/4">
              {cells.map(({ at, text: cell }) => (
                <td
                  key={at}
                  className="max-w-[420px] border-b border-hairline px-3 py-1.5 align-top [overflow-wrap:break-word] whitespace-pre-wrap first:pl-5"
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {isCut && (
        <p className={CUT_NOTE}>
          {body.length === 0
            ? "Only the start of this file is shown here."
            : `Only the first ${String(rows.length)} rows are shown here.`}
        </p>
      )}
    </>
  );
}

function PlainText({ text }: { readonly text: string }) {
  const { shown, isCut } = cutText(text);
  return (
    <>
      <pre className="max-w-[960px] px-5 py-5 font-mono text-[13px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
        {shown}
      </pre>
      {isCut && <p className={CUT_NOTE}>Only the start of this file is shown here.</p>}
    </>
  );
}

/** The words of a text file, or the rows of a table. */
export function TextPreview(props: {
  readonly itemId: string;
  readonly file: AttachmentView;
  readonly isTable: boolean;
  readonly onClose: () => void;
}) {
  const { hasFailed, fail } = useShowFailure(props.file, props.onClose);
  const text = useFileText({ itemId: props.itemId, partId: props.file.id }, fail);
  if (hasFailed) return <PreviewNote state="failed" />;
  if (text === undefined) return <PreviewNote state="opening" />;
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- lets the keyboard scroll it
    <div tabIndex={0} className="min-h-0 flex-1 overflow-auto outline-none">
      {props.isTable ? <Table text={text} /> : <PlainText text={text} />}
    </div>
  );
}
