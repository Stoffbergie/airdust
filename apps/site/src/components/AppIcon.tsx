import { APP_PICTURES, type AppId } from "../data/people.ts";

interface AppIconProps {
  readonly app: AppId;
  readonly loading?: "eager" | "lazy";
}

export function AppIcon({ app, loading = "lazy" }: AppIconProps) {
  return (
    <img
      src={APP_PICTURES[app]}
      alt=""
      width={256}
      height={256}
      loading={loading}
      fetchPriority="low"
    />
  );
}
