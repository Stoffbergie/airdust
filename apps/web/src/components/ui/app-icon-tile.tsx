import type { AppIconTheme } from "../../lib/workspaceTypes.ts";

const ICON_SRC: Record<AppIconTheme, string> = {
  cobalt: "/icons/airdust-cobalt.svg",
  carbon: "/icons/airdust-carbon.svg",
  stone: "/icons/airdust-stone.svg",
};

const SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "h-7 w-7 rounded-[7px]",
  md: "h-[38px] w-[38px] rounded-[9.5px]",
  lg: "h-[60px] w-[60px] rounded-[15px]",
};

/** One of the app icons to choose from. */
export function AppIconTile({
  theme,
  size = "md",
}: {
  readonly theme: AppIconTheme;
  readonly size?: "sm" | "md" | "lg" | undefined;
}) {
  return (
    <span
      className={`inline-block shrink-0 overflow-hidden shadow-[0_2px_8px_rgba(26,26,24,0.14),inset_0_0_0_1px_rgba(255,255,255,0.14)] ${SIZE_CLASSES[size]}`}
    >
      <img
        src={ICON_SRC[theme]}
        alt={`Airdust ${theme} app icon`}
        className="block h-full w-full object-cover"
      />
    </span>
  );
}
