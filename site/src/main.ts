const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const fanScrollsAsRow = window.matchMedia("(max-width: 760px)");

const HOVER_DWELL_MS = 160;

const CENTRED_RATIO = 0.75;

const FIGURE_PLAY_RATIO = 0.35;

function setupHeroVideo(video: HTMLVideoElement, playback: HTMLButtonElement) {
  let viewerChoice: "play" | "pause" | null = null;
  let inView = false;

  function shouldPlay(): boolean {
    if (viewerChoice === "pause") {
      return false;
    }
    if (viewerChoice === "play") {
      return true;
    }
    return !reduceMotion.matches;
  }

  function syncPlayback() {
    const playing = !video.paused;
    playback.dataset.state = playing ? "playing" : "paused";
    playback.setAttribute("aria-label", playing ? "Pause the demo" : "Play the demo");
  }

  function play() {
    video.play().catch(syncPlayback);
  }

  video.addEventListener("play", syncPlayback);
  video.addEventListener("pause", syncPlayback);

  playback.addEventListener("click", () => {
    if (video.paused) {
      viewerChoice = "play";
      play();
      return;
    }
    viewerChoice = "pause";
    video.pause();
  });

  reduceMotion.addEventListener("change", () => {
    if (reduceMotion.matches) {
      if (viewerChoice !== "play") {
        video.pause();
      }
      return;
    }
    if (inView && shouldPlay()) {
      play();
    }
  });

  const observer = new IntersectionObserver(
    (entries) => {
      const latest = entries[entries.length - 1];
      if (!latest) {
        return;
      }
      inView = latest.isIntersecting;
      if (inView && shouldPlay()) {
        play();
        return;
      }
      video.pause();
    },
    { threshold: 0.1 },
  );
  observer.observe(video);

  playback.hidden = false;
  syncPlayback();
}

function radioForCard(card: HTMLLabelElement): HTMLInputElement | null {
  const radio = document.getElementById(card.htmlFor);
  return radio instanceof HTMLInputElement ? radio : null;
}

function setupThemeFan(fan: HTMLElement) {
  const cards = Array.from(fan.querySelectorAll<HTMLLabelElement>(".fan-card"));

  function scrollToCard(card: HTMLLabelElement) {
    if (!fanScrollsAsRow.matches) {
      return;
    }
    const left = card.offsetLeft - (fan.clientWidth - card.offsetWidth) / 2;
    fan.scrollTo({ left, behavior: reduceMotion.matches ? "auto" : "smooth" });
  }

  function bringToFront(card: HTMLLabelElement) {
    const radio = radioForCard(card);
    if (!radio || radio.checked) {
      return;
    }
    radio.checked = true;
    radio.dispatchEvent(new Event("change", { bubbles: true }));
  }

  for (const card of cards) {
    radioForCard(card)?.addEventListener("change", () => {
      scrollToCard(card);
    });
  }

  let dwellTimer = 0;
  let lastX = -1;
  let lastY = -1;

  fan.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || fanScrollsAsRow.matches) {
      return;
    }
    if (event.clientX === lastX && event.clientY === lastY) {
      return;
    }
    lastX = event.clientX;
    lastY = event.clientY;
    window.clearTimeout(dwellTimer);
    const card =
      event.target instanceof Element ? event.target.closest<HTMLLabelElement>(".fan-card") : null;
    if (!card) {
      return;
    }
    dwellTimer = window.setTimeout(() => {
      bringToFront(card);
    }, HOVER_DWELL_MS);
  });

  fan.addEventListener("pointerleave", () => {
    window.clearTimeout(dwellTimer);
  });

  const centred = new IntersectionObserver(
    (entries) => {
      if (!fanScrollsAsRow.matches) {
        return;
      }
      for (const entry of entries) {
        if (
          entry.intersectionRatio < CENTRED_RATIO ||
          !(entry.target instanceof HTMLLabelElement)
        ) {
          continue;
        }
        const radio = radioForCard(entry.target);
        if (radio) {
          radio.checked = true;
        }
      }
    },
    { root: fan, threshold: CENTRED_RATIO },
  );
  for (const card of cards) {
    centred.observe(card);
  }
}

function setupFigures(figures: ReadonlyArray<Element>) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio >= FIGURE_PLAY_RATIO) {
          entry.target.classList.add("in-view");
          continue;
        }
        if (!entry.isIntersecting) {
          entry.target.classList.remove("in-view");
        }
      }
    },
    { threshold: [0, FIGURE_PLAY_RATIO] },
  );
  for (const figure of figures) {
    observer.observe(figure);
  }
}

const heroVideo = document.getElementById("hero-video");
const heroPlayback = document.getElementById("hero-playback");
if (heroVideo instanceof HTMLVideoElement && heroPlayback instanceof HTMLButtonElement) {
  setupHeroVideo(heroVideo, heroPlayback);
}

const fan = document.getElementById("fan");
if (fan) {
  setupThemeFan(fan);
}

setupFigures(Array.from(document.querySelectorAll("[data-fig]")));
