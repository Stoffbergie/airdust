import type { SpokenLine } from "../data/people.ts";
import { Message } from "./Message.tsx";

interface MessagesProps {
  readonly lines: ReadonlyArray<SpokenLine>;
}

export function Messages({ lines }: MessagesProps) {
  return lines.map((line, i) => (
    <Message key={line.text} {...line} isSame={lines[i - 1]?.who === line.who} />
  ));
}
