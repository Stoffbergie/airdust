import { createContext } from "react";

/**
 * Whether every message has its hover bar, for someone who goes through them with the keyboard.
 * Otherwise a message gets one once the pointer is on it.
 */
export const MessageBarsContext = createContext(false);
