interface PictureProps {
  readonly avifSrcSet: string;
  readonly webpSrcSet: string;
  readonly fallbackSrc: string;
  readonly sizes?: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly className?: string;
  readonly pictureClassName?: string;
  readonly loading?: "eager" | "lazy";
  readonly fetchPriority?: "high" | "low" | "auto";
}

export function Picture({
  avifSrcSet,
  webpSrcSet,
  fallbackSrc,
  sizes,
  alt,
  width,
  height,
  className,
  pictureClassName,
  loading = "lazy",
  fetchPriority,
}: PictureProps) {
  return (
    <picture className={pictureClassName}>
      <source type="image/avif" srcSet={avifSrcSet} sizes={sizes} />
      <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} />
      <img
        src={fallbackSrc}
        alt={alt}
        width={width}
        height={height}
        className={className}
        loading={loading}
        decoding="async"
        fetchPriority={fetchPriority}
      />
    </picture>
  );
}
