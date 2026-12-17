import type { AppIconTheme } from "../../lib/workspaceTypes.ts";

interface AppIconTileProps {
  readonly theme: AppIconTheme;
  readonly size?: "sm" | "md" | "lg";
}

const ICON_SRC: Record<AppIconTheme, string> = {
  cobalt: "/icons/airdust-cobalt.jpg",
  carbon: "/icons/airdust-carbon.jpg",
  stone: "/icons/airdust-stone.jpg",
};

const SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "h-7 w-7 rounded-[7px]",
  md: "h-12 w-12 rounded-[12px]",
  lg: "h-[60px] w-[60px] rounded-[15px]",
};

export function AppIconTile({ theme, size = "md" }: AppIconTileProps) {
  return (
    <span
      className={`inline-block shrink-0 overflow-hidden shadow-[0_2px_8px_rgba(26,26,24,0.14),inset_0_0_0_1px_rgba(255,255,255,0.14)] ${SIZE_CLASSES[size]}`}
    >
      <img
        src={ICON_SRC[theme]}
        alt={`Airdust ${theme} app icon`}
        className="block h-full w-full scale-[1.92] object-cover object-[50%_52.5%]"
      />
    </span>
  );
}
