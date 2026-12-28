import { useState } from "react";

import type { ChatLoading } from "../lib/useChatLoader.ts";

/** Says that part of a conversation could not be read, with a button that tries again. */
export function ChatLoadFailure(props: {
  readonly what: "messages" | "replies";
  readonly loading: ChatLoading;
}) {
  const { isTrying, tryAgain } = props.loading;
  const [hasPressed, setHasPressed] = useState(false);
  if (hasPressed && !isTrying) setHasPressed(false);
  const retry = () => {
    setHasPressed(true);
    if (!isTrying || hasPressed) tryAgain();
  };
  return (
    <>
      These {props.what} could not be opened.{" "}
      <button
        type="button"
        onClick={retry}
        className="cursor-pointer font-semibold text-ink hover:underline"
      >
        {hasPressed ? "Trying again…" : "Try again"}
      </button>
    </>
  );
}
