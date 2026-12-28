import { Contrast, Copy, Mail, Paperclip, Printer } from "lucide-react";

import { duplicateFileDetail } from "../lib/printableFiles.ts";
import type { MailPrint } from "../lib/useMailPrint.ts";
import { CountStepper } from "./ui/count-stepper.tsx";
import { FieldRow } from "./ui/field-row.tsx";
import { FileName } from "./ui/file-name.tsx";
import { SoftChoice } from "./ui/soft-choice.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const ICON = { size: 18, strokeWidth: 1.9 };
const MOST_COPIES = 99;

function PrinterRow({ print }: { readonly print: MailPrint }) {
  const { printers, printer, change } = print;
  return (
    <FieldRow icon={<Printer {...ICON} />}>
      {printers?.length === 0 && (
        <span className="text-[14px] text-ink-muted">No printer on this Mac</span>
      )}
      {printers?.map(({ id, name }) => (
        <SoftChoice
          key={id}
          title={name}
          isOn={id === printer?.id}
          onClick={() => change({ printerId: id })}
        >
          {name}
        </SoftChoice>
      ))}
    </FieldRow>
  );
}

function CopiesRow({ print }: { readonly print: MailPrint }) {
  const { copies, isTwoSided } = print.choices;
  return (
    <FieldRow icon={<Copy {...ICON} />}>
      <CountStepper
        count={copies}
        most={MOST_COPIES}
        label={copies === 1 ? "1 copy" : `${String(copies)} copies`}
        fewerLabel="Fewer copies"
        moreLabel="More copies"
        onChange={(next) => print.change({ copies: next })}
      />
      <span className="ml-2.5 flex items-center gap-[9px] text-[14px] text-ink-secondary stacked:ml-0">
        Both sides
        <ToggleSwitch
          size="sm"
          label="Both sides"
          checked={isTwoSided}
          onChange={(next) => print.change({ isTwoSided: next })}
        />
      </span>
    </FieldRow>
  );
}

function FilesRow({ print }: { readonly print: MailPrint }) {
  const { fileKeys } = print.choices;
  const toggle = (key: string) => {
    const next = new Set(fileKeys);
    if (!next.delete(key)) next.add(key);
    print.change({ fileKeys: next });
  };
  return (
    <FieldRow icon={<Paperclip {...ICON} />}>
      {print.files.map((file) => {
        const detail = duplicateFileDetail(file, print.files);
        const label = detail === undefined ? file.name : `${file.name} (${detail})`;
        return (
          <SoftChoice
            key={file.key}
            title={label}
            isOn={fileKeys.has(file.key)}
            onClick={() => toggle(file.key)}
          >
            <FileName name={file.name} className="max-w-[min(260px,100%)]" />
            {detail !== undefined && (
              <span title={detail} className="max-w-[160px] truncate text-[12px] text-ink-muted">
                {detail}
              </span>
            )}
          </SoftChoice>
        );
      })}
    </FieldRow>
  );
}

/** Everything there is to choose about a print, a row each. */
export function MailPrintChoices({ print }: { readonly print: MailPrint }) {
  const { isWhole, isColour } = print.choices;
  return (
    <>
      <PrinterRow print={print} />
      <CopiesRow print={print} />
      {print.mailCount > 1 && print.hasSingleMail && (
        <FieldRow icon={<Mail {...ICON} />}>
          <SoftChoice isOn={!isWhole} onClick={() => print.change({ isWhole: false })}>
            This mail
          </SoftChoice>
          <SoftChoice isOn={isWhole} onClick={() => print.change({ isWhole: true })}>
            Whole conversation
          </SoftChoice>
        </FieldRow>
      )}
      {print.files.length > 0 && <FilesRow print={print} />}
      <FieldRow icon={<Contrast {...ICON} />}>
        <SoftChoice isOn={isColour} onClick={() => print.change({ isColour: true })}>
          Colour
        </SoftChoice>
        <SoftChoice isOn={!isColour} onClick={() => print.change({ isColour: false })}>
          Black and white
        </SoftChoice>
      </FieldRow>
    </>
  );
}
