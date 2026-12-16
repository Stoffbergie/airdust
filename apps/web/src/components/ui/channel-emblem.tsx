interface ChannelEmblemProps {
  readonly channelId: string;
  readonly size?: "sm" | "md";
}

const CHANNEL_MESH: Record<string, string> = {
  "product-launch":
    "radial-gradient(ellipse at 22% 14%, #FFB578 0%, transparent 58%), radial-gradient(ellipse at 74% 66%, #C25649 0%, transparent 76%), #622D36",
  architecture:
    "radial-gradient(ellipse at 82% 20%, #80D7EF 0%, transparent 58%), radial-gradient(ellipse at 30% 75%, #346AC4 0%, transparent 76%), #142C57",
  "design-crit":
    "radial-gradient(ellipse at 20% 82%, #D6A4F5 0%, transparent 58%), radial-gradient(ellipse at 70% 25%, #8051B4 0%, transparent 76%), #352052",
  "release-ops":
    "radial-gradient(ellipse at 75% 82%, #91E2B8 0%, transparent 58%), radial-gradient(ellipse at 20% 30%, #228879 0%, transparent 76%), #103C38",
  engineering:
    "radial-gradient(ellipse at 82% 20%, #80D7EF 0%, transparent 58%), radial-gradient(ellipse at 30% 75%, #346AC4 0%, transparent 76%), #142C57",
  design:
    "radial-gradient(ellipse at 20% 82%, #D6A4F5 0%, transparent 58%), radial-gradient(ellipse at 70% 25%, #8051B4 0%, transparent 76%), #352052",
  general:
    "radial-gradient(ellipse at 75% 82%, #91E2B8 0%, transparent 58%), radial-gradient(ellipse at 20% 30%, #228879 0%, transparent 76%), #103C38",
};

const FALLBACK_MESH =
  "radial-gradient(ellipse at 22% 14%, #FFB578 0%, transparent 58%), radial-gradient(ellipse at 74% 66%, #C25649 0%, transparent 76%), #622D36";

export function ChannelEmblem({ channelId, size = "md" }: ChannelEmblemProps) {
  const dimension = size === "sm" ? "h-[17px] w-[17px] rounded-[5px]" : "h-7 w-7 rounded-[8px]";
  const background = CHANNEL_MESH[channelId] ?? FALLBACK_MESH;

  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)] ${dimension}`}
      style={{ background }}
    />
  );
}
