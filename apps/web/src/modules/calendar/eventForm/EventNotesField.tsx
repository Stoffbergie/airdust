import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";

/** The notes of an event, which grow with what is typed. */
export function EventNotesField(props: {
  readonly notes: string;
  readonly onType: (notes: string) => void;
}) {
  return (
    <FieldRow icon={<Icon name="text-lines" size="large" />}>
      <textarea
        aria-label="Notes"
        placeholder="Notes or agenda"
        rows={1}
        value={props.notes}
        onChange={(event) => props.onType(event.target.value)}
        className="field-sizing-content max-h-40 min-h-9 w-full resize-none border-0 bg-transparent px-1 py-2 text-[14px] leading-5 text-ink outline-none placeholder:text-ink-muted"
      />
    </FieldRow>
  );
}
