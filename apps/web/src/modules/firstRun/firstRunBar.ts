const LAST_BEFORE_DONE = 96;
/** How much of what is left the bar may fill by itself while the numbers stand still. */
const HEADSTART = 0.25;

export interface FirstRunBar {
  /** Where the bar stands, from 0 to 100. */
  readonly shown: number;
  /** The smallest share that was seen, as what was here before does not count as progress. */
  readonly startShare: number;
}

export const EMPTY_BAR: FirstRunBar = { shown: 0, startShare: 1 };

/** Where the bar stands for what was read: ahead at the start, so that the end goes slower. */
function easeShare(share: number, startShare: number): number {
  if (startShare >= 1) return 0;
  const read = (share - startShare) / (1 - startShare);
  return LAST_BEFORE_DONE * (1 - (1 - read) ** 2.2);
}

function moveOn(shown: number, read: number): number {
  if (shown < read) return Math.min(read, shown + Math.max(0.3, (read - shown) * 0.12));
  const ceiling = read + (LAST_BEFORE_DONE - read) * HEADSTART;
  return Math.max(shown, shown + (ceiling - shown) * 0.08);
}

interface FirstRunReading {
  /** How much of everything is here, from 0 to 1. */
  readonly share: number;
  readonly isSettled: boolean;
}

/**
 * Moves the bar on by one tick, never back. It follows what was really read, and creeps on by
 * itself in between, slower and slower and never far ahead of that.
 */
export function advanceBar(bar: FirstRunBar, { share, isSettled }: FirstRunReading): FirstRunBar {
  const { shown } = bar;
  const startShare = Math.min(bar.startShare, share);
  if (isSettled)
    return { shown: Math.min(100, shown + Math.max(4, (100 - shown) * 0.2)), startShare };
  return { shown: moveOn(shown, easeShare(share, startShare)), startShare };
}

/** Puts the bar where it belongs at once, for someone who asked for less movement. */
export function placeBar(bar: FirstRunBar, { share, isSettled }: FirstRunReading): FirstRunBar {
  const startShare = Math.min(bar.startShare, share);
  const read = isSettled ? 100 : easeShare(share, startShare);
  return { shown: Math.max(bar.shown, read), startShare };
}
