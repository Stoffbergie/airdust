/** The part of the window program that stays out of the way of the person at the Mac. */
export const WINDOW_FRONT_SOURCE = String.raw`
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
`;
