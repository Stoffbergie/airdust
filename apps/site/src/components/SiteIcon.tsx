import type { SpriteIconId } from "./IconSprite.tsx";

interface SiteIconProps {
  readonly id: SpriteIconId;
  readonly size: number;
  readonly className?: string;
}

export function SiteIcon({ id, size, className }: SiteIconProps) {
  return (
    <svg width={size} height={size} className={className} aria-hidden="true" focusable="false">
      <use href={`#ico-${id}`} />
    </svg>
  );
}
