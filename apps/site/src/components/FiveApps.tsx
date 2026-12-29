import type { AppId } from "../data/people.ts";
import { AppIcon } from "./AppIcon.tsx";

const FIVE_APPS: ReadonlyArray<AppId> = ["mail", "teams", "slack", "whatsapp", "calendar"];

interface FiveAppsProps {
  readonly loading?: "eager" | "lazy";
}

export function FiveApps({ loading = "lazy" }: FiveAppsProps) {
  return (
    <div className="five">
      {FIVE_APPS.map((app) => (
        <AppIcon key={app} app={app} loading={loading} />
      ))}
    </div>
  );
}
