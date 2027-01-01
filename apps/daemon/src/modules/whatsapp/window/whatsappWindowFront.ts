/** The part of the window program that stays out of the way of the person at the Mac. */
export const WINDOW_FRONT_SOURCE = String.raw`
/** Each takes WhatsApp about five milliseconds. */
const AWAY_TRIES = 80;

function isInUse() {
  return !ax.isLocked() && ax.isWhatsAppInFront() && ax.secondsSinceInput() < QUIET_SECONDS;
}
/** Does nothing while the person uses WhatsApp, so that nothing changes under their hands. */
function requireFree() {
  if (ax.isLocked()) refuse("whatsapp_locked");
  if (isInUse()) refuse("whatsapp_in_use");
}

function pressWhenFree(element, reason) {
  requireFree();
  press(element, reason);
}

/** Puts the app the person is in back in front, when WhatsApp came there by itself. */
let stayBehind = () => undefined;
/** Has a menu out of sight once something in it was pressed, which WhatsApp then still does. */
let hideMenu = () => {
  ax.wait(0.1);
  stayBehind();
};

function setHidden(isHidden) {
  ax.set(ax.app(), "AXHidden", isHidden);
}
/**
 * Wakes a WhatsApp that is out of sight, as it opens no conversation and takes no file before that.
 * A link would do that too, but with a Dock icon and a window in sight. MacOS puts the window back
 * on the screen as it comes out, so it is moved away until that is over.
 */
function wake(window) {
  setHidden(true);
  ax.wait(0.25);
  setHidden(false);
  for (let tries = 0; tries < AWAY_TRIES; tries += 1) ax.moveAway(window);
  ax.wait(0.05);
  ax.act(window, "AXRaise");
}
/**
 * Finds where to put the window back once it was moved away. One that was there before was left by
 * a program that broke off, and gets a place where the person can see it.
 */
function findHome(window, place) {
  return ax.isSame(place, ax.readPlace(window)) ? ax.nearPlace() : place;
}
/** Has WhatsApp out of sight again, with its window where the person left it. */
function rest(window, home) {
  setHidden(true);
  ax.wait(0.3);
  until(2, () => {
    ax.move(window, home);
    ax.wait(0.1);
    return ax.isSame(ax.readPlace(window), home);
  });
}
/** Does something in a WhatsApp that is out of sight, and always leaves it out of sight again. */
function whileOutOfSight(window, work) {
  let home = ax.readPlace(window);
  try {
    wake(window);
    home = findHome(window, home);
    hideMenu = () => {
      wake(window);
      stayBehind();
    };
    return work();
  } finally {
    rest(window, home);
  }
}
`;
