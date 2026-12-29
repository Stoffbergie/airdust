export const PEOPLE = {
  you: "You",
  annelie: "Annelie Kruger",
  daniel: "Daniel Kessler",
  ines: "Ines Carvalho",
  lena: "Lena",
  sanne: "Sanne Hoekstra",
  thabo: "Thabo Mokoena",
} as const;

export type PersonId = keyof typeof PEOPLE;

export const APP_PICTURES = {
  mail: "/images/app-mail.webp",
  teams: "/images/app-teams.webp",
  slack: "/images/app-slack.webp",
  whatsapp: "/images/app-whatsapp.svg",
  calendar: "/images/app-calendar.svg",
  notes: "/images/app-notes.webp",
  reminders: "/images/app-reminders.webp",
} as const;

export type AppId = keyof typeof APP_PICTURES;

export const FACE_PICTURES: Readonly<Record<PersonId, string>> = {
  you: "/images/face-you.webp",
  annelie: "/images/face-annelie.webp",
  daniel: "/images/face-daniel.webp",
  ines: "/images/face-ines.webp",
  lena: "/images/face-lena.webp",
  sanne: "/images/face-sanne.webp",
  thabo: "/images/face-thabo.webp",
};

export interface SpokenLine {
  readonly who: PersonId;
  readonly text: string;
  readonly when?: string;
}
