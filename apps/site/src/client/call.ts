import { all, isPressed, one } from "./page.ts";

function callLine(isInCall: boolean, hasMic: boolean, hasCamera: boolean): string {
  if (!hasMic && !hasCamera) {
    return "Muted, camera off. Pyjamas are fine";
  }
  if (!hasCamera) {
    return "Camera off. Pyjamas are fine";
  }
  if (!hasMic) {
    return "You’re muted";
  }
  return isInCall ? "Your hair looks fine" : "Starts in 4 min";
}

/** Makes the mirror before the call work: camera, microphone, join and leave. */
export function startCall(): void {
  const camera = one("[data-ctl=cam]");
  const mic = one("[data-ctl=mic]");
  const join = one("#join");
  let isInCall = false;

  const show = () => {
    join.textContent = isInCall ? "Leave" : "Join";
    one("#who").textContent = isInCall ? "You’re in" : "Ines is already in";
    one("#when").textContent = callLine(isInCall, isPressed(mic), isPressed(camera));
    one("#cam").classList.toggle("in", isInCall);
    one("#cam").classList.toggle("dark", !isPressed(camera));
  };
  join.addEventListener("click", () => {
    isInCall = !isInCall;
    show();
  });
  for (const button of all("[data-ctl]")) {
    button.addEventListener("click", () => {
      button.setAttribute("aria-pressed", String(!isPressed(button)));
      show();
    });
  }
}
