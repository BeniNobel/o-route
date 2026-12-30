export type Language = "en" | "fr";

const STORAGE_KEY = "o-route:language";

export const copy = {
  en: {
    city: "ottawa",
    heading: "traffic events",
    introBeforeLink: "The City of Ottawa publishes a ",
    introLink: "traffic-event feed",
    introAfterLink:
      " in English and French. This site shows the events currently listed.",
    note: "Locations and schedules come from the City. An event leaving the feed does not confirm that a road has reopened.",
    loading: "Loading traffic events…",
    empty: "No current traffic events.",
    pageTitle: "O-Route — Ottawa traffic events",
  },
  fr: {
    city: "ottawa",
    heading: "événements de circulation",
    introBeforeLink: "La Ville d’Ottawa publie un ",
    introLink: "fil d’événements de circulation",
    introAfterLink:
      " en anglais et en français. Ce site présente les événements actuellement inscrits.",
    note: "Les lieux et les dates proviennent de la Ville. La disparition d’un événement du fil ne confirme pas qu’une route est rouverte.",
    loading: "Chargement des événements…",
    empty: "Aucun événement de circulation en cours.",
    pageTitle: "O-Route — Événements de circulation à Ottawa",
  },
} as const;

const eventTypes: Record<Language, Record<string, string>> = {
  en: {
    INCIDENT: "Incident",
    CONSTRUCTION: "Construction",
    SPECIAL_EVENT: "Special event",
  },
  fr: {
    INCIDENT: "Incident",
    CONSTRUCTION: "Construction",
    SPECIAL_EVENT: "Événement spécial",
  },
};

export function readLanguage(): Language {
  try {
    return localStorage.getItem(STORAGE_KEY) === "fr" ? "fr" : "en";
  } catch {
    return "en";
  }
}

export function rememberLanguage(language: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // The switch still works for this visit if storage is unavailable.
  }
}

export function eventTypeLabel(type: string, language: Language): string {
  return eventTypes[language][type] ?? type;
}

function readDate(value: string): Date | null {
  const dateText = value.slice(0, 10);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return null;

  const date = new Date(`${dateText}T12:00:00Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== dateText
  ) {
    return null;
  }

  return date;
}

export function formatDateRange(
  start: string,
  end: string,
  language: Language,
): string | null {
  const startDate = readDate(start);
  const endDate = readDate(end);

  if (!startDate || !endDate || startDate > endDate) return null;

  const locale = language === "fr" ? "fr-CA" : "en-CA";
  const shortDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const fullDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

  if (startDate.getTime() === endDate.getTime()) {
    return fullDate.format(startDate);
  }

  if (startDate.getUTCFullYear() === endDate.getUTCFullYear()) {
    return `${shortDate.format(startDate)}–${fullDate.format(endDate)}`;
  }

  return `${fullDate.format(startDate)}–${fullDate.format(endDate)}`;
}

export function formatLastChecked(
  checkedAt: string,
  language: Language,
): string {
  const seconds = Math.max(0, (Date.now() - Date.parse(checkedAt)) / 1000);
  const minutes = seconds / 60;
  const hours = minutes / 60;

  let amount: number;
  let unit: "s" | "m" | "h" | "d";

  if (seconds < 45) {
    amount = 1;
    unit = "s";
  } else if (seconds < 90) {
    amount = 1;
    unit = "m";
  } else if (minutes < 45) {
    amount = Math.round(minutes);
    unit = "m";
  } else if (minutes < 90) {
    amount = 1;
    unit = "h";
  } else if (hours < 24) {
    amount = Math.round(hours);
    unit = "h";
  } else {
    amount = Math.floor(hours / 24);
    unit = "d";
  }

  if (language === "fr") {
    const frenchUnit = unit === "m" ? "min" : unit === "d" ? "j" : unit;
    return `Dernière mise à jour il y a ${amount} ${frenchUnit}.`;
  }

  return `Last updated ${amount}${unit} ago.`;
}
