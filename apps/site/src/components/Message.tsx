import { PEOPLE, type SpokenLine } from "../data/people.ts";
import { Face } from "./Face.tsx";

interface MessageProps extends SpokenLine {
  /** True when the same person also wrote the message above. */
  readonly isSame: boolean;
}

export function Message({ who, text, when, isSame }: MessageProps) {
  return (
    <div className={isSame ? "msg same" : "msg"} data-who={who}>
      <Face person={who} />
      <div>
        <b>
          {PEOPLE[who]}
          {when !== undefined && <time>{when}</time>}
        </b>
        {text}
      </div>
    </div>
  );
}
