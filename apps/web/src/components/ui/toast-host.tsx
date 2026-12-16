import { Toast, ToastAction, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/react/toast";

export function ToastHost() {
  return (
    <ToastRegion
      side="bottom"
      align="center"
      maxVisible={3}
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-0 bottom-[76px] z-[60] mx-auto flex w-fit flex-col items-center gap-2"
    >
      {(entry) => (
        <Toast
          key={entry.id}
          className="airdust-popover-enter pointer-events-auto flex items-center gap-3 rounded-[10px] border border-hairline-strong bg-ink px-3.5 py-2 text-[12.5px] font-medium text-[var(--sheet-canvas)] shadow-[var(--shadow-popover)]"
        >
          <div className="flex flex-col">
            <ToastTitle className="leading-4 font-medium" />
            <ToastDescription className="text-[11.5px] opacity-80" />
          </div>
          {entry.action !== undefined && (
            <ToastAction className="cursor-pointer rounded-[6px] bg-white/14 px-2 py-0.5 text-[12px] font-semibold hover:bg-white/22" />
          )}
        </Toast>
      )}
    </ToastRegion>
  );
}
