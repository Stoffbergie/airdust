type Theme = "dark" | "light";

const root = document.documentElement;
const nav = document.getElementById("nav");
const navSentinel = document.getElementById("nav-sentinel");
const themeToggle = document.getElementById("theme-toggle");
const heroFrame = document.getElementById("hero-frame");
const heroSwitch = document.getElementById("hero-switch");
const closeupFrame = document.getElementById("closeup-frame");
const closeupSwitch = document.getElementById("closeup-switch");
const themePictures = Array.from(document.querySelectorAll<HTMLElement>("[data-theme-picture]"));

if (nav && navSentinel) {
  const observer = new IntersectionObserver((entries) => {
    const latest = entries[entries.length - 1];
    if (latest) {
      nav.classList.toggle("scrolled", !latest.isIntersecting);
    }
  });
  observer.observe(navSentinel);
}

function currentTheme(): Theme {
  return root.dataset.theme === "light" ? "light" : "dark";
}

function syncThemePictures(next: Theme, animate: boolean) {
  for (const picture of themePictures) {
    const sources = Array.from(picture.querySelectorAll<HTMLSourceElement>("[data-theme-source]"));
    const img = picture.querySelector<HTMLImageElement>("[data-theme-img]");
    if (sources.length === 0 || !img) {
      continue;
    }

    let changed = false;
    for (const source of sources) {
      const nextMedia = source.dataset.themeSource === next ? "all" : "not all";
      if (source.media !== nextMedia) {
        changed = true;
        source.media = nextMedia;
      }
    }

    if (animate && changed) {
      img.classList.add("is-swapping");
      const clearSwap = () => {
        img.classList.remove("is-swapping");
      };
      img.addEventListener("load", clearSwap, { once: true });
      window.setTimeout(clearSwap, 260);
    }
  }
}

function showView(
  frame: HTMLElement | null,
  switcher: HTMLElement | null,
  attribute: string,
  view: string,
  animate: boolean,
) {
  if (!frame || !switcher) {
    return;
  }
  const buttons = Array.from(switcher.querySelectorAll<HTMLButtonElement>("button"));
  const layers = Array.from(frame.querySelectorAll<HTMLElement>(".shot-layer"));
  const current = frame.querySelector<HTMLElement>(".shot-layer.is-active");
  const next = frame.querySelector<HTMLElement>(`.shot-layer[data-view="${view}"]`);
  if (!next) {
    return;
  }

  if (next !== current) {
    for (const layer of layers) {
      layer.classList.remove("is-leaving");
      layer.setAttribute("aria-hidden", "true");
    }
    if (current) {
      current.classList.remove("is-active");
      if (animate) {
        current.classList.add("is-leaving");
        window.setTimeout(() => {
          current.classList.remove("is-leaving");
        }, 320);
      }
    }
    next.classList.add("is-active");
    next.removeAttribute("aria-hidden");
  }

  for (let index = 0; index < buttons.length; index += 1) {
    const button = buttons[index];
    if (!button) {
      continue;
    }
    const pressed = button.getAttribute(attribute) === view;
    button.setAttribute("aria-pressed", String(pressed));
    if (pressed) {
      switcher.style.setProperty("--at", String(index));
    }
  }
  frame.dataset.view = view;
}

function applyTheme(next: Theme, persist: boolean) {
  root.dataset.theme = next;
  if (themeToggle) {
    const label = next === "light" ? "Switch to dark appearance" : "Switch to light appearance";
    themeToggle.setAttribute("aria-label", label);
    themeToggle.setAttribute("title", label);
  }
  syncThemePictures(next, persist);
  const heroView = heroFrame?.dataset.view ?? "dark";
  if (heroView === "dark" || heroView === "light") {
    showView(heroFrame, heroSwitch, "data-hero-view", next, persist);
  }
  if (persist) {
    try {
      localStorage.setItem("teamdust-site-theme", next);
    } catch {
      return;
    }
  }
}

heroSwitch?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest("button") : null;
  const view = target?.getAttribute("data-hero-view");
  if (!view) {
    return;
  }
  showView(heroFrame, heroSwitch, "data-hero-view", view, true);
  if (view === "dark" || view === "light") {
    applyTheme(view, true);
  }
});

closeupSwitch?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest("button") : null;
  const view = target?.getAttribute("data-closeup-view");
  if (!view) {
    return;
  }
  showView(closeupFrame, closeupSwitch, "data-closeup-view", view, true);
});

themeToggle?.addEventListener("click", () => {
  applyTheme(currentTheme() === "light" ? "dark" : "light", true);
});

applyTheme(currentTheme(), false);
