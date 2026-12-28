/** How one mail was fitted to the page, so that the paper shows what the preview does. */
export interface MailFit {
  readonly scale: number;
  readonly html: string | undefined;
}

/** Leaves alone what is only stretched, like a dot drawn out to a line. */
function isLargePicture(image: HTMLImageElement, pageWidth: number): boolean {
  return image.naturalWidth > pageWidth && image.getBoundingClientRect().width > pageWidth;
}

function fitMail(mail: HTMLElement): MailFit {
  const shadow = mail.firstElementChild?.shadowRoot;
  if (!shadow) return { scale: 1, html: undefined };
  mail.style.zoom = "1";
  const pageWidth = mail.clientWidth;
  const largePictures = [...shadow.querySelectorAll("img")].filter((image) =>
    isLargePicture(image, pageWidth),
  );
  for (const image of largePictures) {
    image.style.setProperty("max-width", "100%", "important");
    image.style.setProperty("height", "auto", "important");
  }
  const rightToLeft = [...shadow.querySelectorAll('[dir="rtl" i]')];
  const widths = [mail, ...rightToLeft].map((element) => element.scrollWidth);
  const scale = Math.min(1, pageWidth / Math.max(...widths));
  mail.style.zoom = String(scale);
  return { scale, html: shadow.innerHTML };
}

/** Shrinks each mail that is wider than the page until it fits. Returns how each mail was fitted. */
export function fitMailsToPage(doc: Document): ReadonlyArray<MailFit> {
  doc.documentElement.dataset["measuring"] = "1";
  const fits = [...doc.querySelectorAll<HTMLElement>(".mail")].map(fitMail);
  delete doc.documentElement.dataset["measuring"];
  return fits;
}
