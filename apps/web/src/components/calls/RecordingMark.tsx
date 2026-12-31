/** Says that the call is being recorded, for as long as it is. */
export function RecordingMark() {
  return (
    <span
      role="status"
      className="flex shrink-0 animate-[airdust-appear_240ms_ease-out] items-center gap-1.5 text-[13px] font-semibold text-danger motion-reduce:animate-none"
    >
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
      Recording
    </span>
  );
}
