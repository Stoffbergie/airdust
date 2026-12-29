import { type AppId, FACE_PICTURES, type PersonId } from "../data/people.ts";
import { AppIcon } from "./AppIcon.tsx";

interface FaceProps {
  readonly person?: PersonId | undefined;
  readonly app?: AppId | undefined;
}

/** A person with a small app badge, or only the app when nobody in particular wrote. */
export function Face({ person, app }: FaceProps) {
  return (
    <span className={person === undefined ? "face sq" : "face"}>
      {person !== undefined && (
        <img
          src={FACE_PICTURES[person]}
          alt=""
          width={128}
          height={128}
          loading="lazy"
          data-face={person}
        />
      )}
      {app !== undefined && <AppIcon app={app} />}
    </span>
  );
}
