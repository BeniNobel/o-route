import "./styles.css";
import { animate } from "motion";

import {
  parseEventSnapshot,
  type EventSnapshot,
  type TrafficEvent,
} from "./events";
import {
  copy,
  eventTypeLabel,
  formatDateRange,
  formatLastChecked,
  readLanguage,
  rememberLanguage,
  type Language,
} from "./i18n";
import { createEventMap } from "./map";

const CHECK_INTERVAL_MS = 60 * 1000;
const CHECK_TIMEOUT_MS = 20 * 1000;
const LANGUAGE_MOTION_DURATION_S = 0.46;

const sourceUrls: Record<Language, string> = {
  en: "https://traffic.ottawa.ca/en/opendata",
  fr: "https://traffic.ottawa.ca/fr/opendata",
};

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Missing app element");
}

app.innerHTML = `
  <main class="app">
    <section class="feed-panel">
      <header class="topbar">
        <a class="wordmark" href="/">O-Route</a>
        <div class="language-switch" role="group" aria-label="Language / Langue">
          <svg viewBox="0 0 104 44" aria-hidden="true" focusable="false">
            <path class="language-switch__shape"></path>
          </svg>
          <button type="button" data-language="en" aria-label="English">EN</button>
          <button type="button" data-language="fr" aria-label="Français">FR</button>
        </div>
      </header>

      <div class="feed-content">
        <div class="introduction">
          <h1 class="introduction__heading">
            <span id="city"></span>
            <span id="heading"></span>
          </h1>
          <p id="source-paragraph"></p>
          <p id="note"></p>
        </div>

        <div id="event-list" class="event-list"></div>
      </div>
    </section>

    <section class="map-panel" aria-labelledby="heading">
      <div id="map" class="map"></div>
    </section>
  </main>
`;

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

const feedPanel = required<HTMLElement>(".feed-panel");
const mapPanel = required<HTMLElement>(".map-panel");
const languageSwitch = required<HTMLElement>(".language-switch");
const languageShape = required<SVGPathElement>(".language-switch__shape");
const cityElement = required<HTMLElement>("#city");
const headingElement = required<HTMLElement>("#heading");
const sourceParagraph = required<HTMLParagraphElement>("#source-paragraph");
const noteElement = required<HTMLParagraphElement>("#note");
const listElement = required<HTMLDivElement>("#event-list");
const mapElement = required<HTMLDivElement>("#map");
const languageButtons = [
  ...document.querySelectorAll<HTMLButtonElement>("[data-language]"),
];

let selectedLanguage: Language = readLanguage();
let lastAttemptAt = 0;
let languageAnimation: ReturnType<typeof animate> | null = null;
let visualLanguageTimer: number | null = null;

function selectionShape(x: number, width: number): string {
  const y = 4;
  const height = 36;
  const radius = 10;
  const right = x + width;
  const bottom = y + height;

  return `M ${x + radius} ${y} L ${right - radius} ${y} Q ${right} ${y} ${right} ${y + radius} L ${right} ${bottom - radius} Q ${right} ${bottom} ${right - radius} ${bottom} L ${x + radius} ${bottom} Q ${x} ${bottom} ${x} ${bottom - radius} L ${x} ${y + radius} Q ${x} ${y} ${x + radius} ${y} Z`;
}

languageSwitch.dataset.visualLanguage = selectedLanguage;
languageShape.setAttribute(
  "d",
  selectedLanguage === "fr" ? selectionShape(58, 46) : selectionShape(0, 46),
);

const snapshots: Record<Language, EventSnapshot | null> = {
  en: null,
  fr: null,
};

type Selection =
  | { kind: "row"; key: string }
  | { kind: "point"; coordinateKey: string }
  | null;

const selections: Record<Language, Selection> = {
  en: null,
  fr: null,
};

const selectionsFromMap: Record<Language, boolean> = {
  en: false,
  fr: false,
};

let checkInFlight = false;
const rawFeeds: Record<Language, string | null> = {
  en: null,
  fr: null,
};

const lastCheckedElement = document.createElement("span");
lastCheckedElement.className = "introduction__checked";

const map = createEventMap(mapElement, (keys, coordinateKey) => {
  selectEvents(keys, coordinateKey, true);
});

function selectedKeysFor(language: Language): string[] {
  const snapshot = snapshots[language];
  const selection = selections[language];
  if (!snapshot || !selection) return [];

  if (selection.kind === "row") {
    return snapshot.events.some((event) => event.key === selection.key)
      ? [selection.key]
      : [];
  }

  return snapshot.events
    .filter(
      (event) =>
        event.geometry?.type === "Point" &&
        JSON.stringify(event.geometry.coordinates) === selection.coordinateKey,
    )
    .map((event) => event.key);
}

function eventTone(type: string): "incident" | "construction" | "other" {
  if (type === "INCIDENT") return "incident";
  if (type === "CONSTRUCTION") return "construction";
  return "other";
}

function updateLastChecked(): void {
  const snapshot = snapshots[selectedLanguage];

  if (snapshot) {
    lastCheckedElement.textContent = formatLastChecked(
      snapshot.checkedAt,
      selectedLanguage,
    );
  }
}

function renderIntroduction(): void {
  const text = copy[selectedLanguage];
  const snapshot = snapshots[selectedLanguage];

  document.documentElement.lang = selectedLanguage;
  document.title = text.pageTitle;

  cityElement.textContent = text.city;
  headingElement.textContent = text.heading;
  noteElement.textContent = text.note;

  const sourceLink = document.createElement("a");
  sourceLink.href = sourceUrls[selectedLanguage];
  sourceLink.textContent = text.introLink;

  sourceParagraph.replaceChildren(
    document.createTextNode(text.introBeforeLink),
    sourceLink,
    document.createTextNode(text.introAfterLink),
  );

  if (snapshot) {
    updateLastChecked();
    sourceParagraph.append(" ", lastCheckedElement);
  } else {
    lastCheckedElement.textContent = "";
  }

  for (const button of languageButtons) {
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.language === selectedLanguage),
    );
  }
}

function createRow(
  event: TrafficEvent,
  activeKeys: ReadonlySet<string>,
): HTMLButtonElement {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "event-row";
  row.dataset.eventKey = event.key;
  row.setAttribute("aria-pressed", String(activeKeys.has(event.key)));
  row.toggleAttribute(
    "data-from-map",
    activeKeys.has(event.key) && selectionsFromMap[selectedLanguage],
  );

  const marker = document.createElement("span");
  marker.className = `event-row__dot event-row__dot--${eventTone(event.type)}`;
  marker.setAttribute("aria-hidden", "true");

  const content = document.createElement("span");
  content.className = "event-row__content";

  const title = document.createElement("span");
  title.className = "event-row__title";

  const type = document.createElement("strong");
  type.textContent = eventTypeLabel(event.type, selectedLanguage);

  const location = document.createElement("span");
  location.textContent = event.location;

  title.append(type, document.createTextNode(" · "), location);

  const detail = document.createElement("span");
  detail.className = "event-row__detail";
  detail.textContent = event.impact;

  const ranges = event.schedule
    .map((range) => formatDateRange(range.start, range.end, selectedLanguage))
    .filter((range): range is string => range !== null);

  if (ranges.length > 0) {
    detail.append(`${event.impact ? " · " : ""}${ranges.join("; ")}`);
  }

  content.append(title);
  if (detail.textContent) content.append(detail);
  row.append(marker, content);

  row.addEventListener("click", () => {
    selectEvents([event.key], null, false);
  });

  return row;
}

function renderList(activeKeys: ReadonlySet<string>): void {
  const snapshot = snapshots[selectedLanguage];
  const scrollTop = feedPanel.scrollTop;

  if (!snapshot) {
    const loading = document.createElement("p");
    loading.className = "event-list__message";
    loading.role = "status";
    loading.textContent = copy[selectedLanguage].loading;
    listElement.replaceChildren(loading);
    return;
  }

  if (snapshot.events.length === 0) {
    const empty = document.createElement("p");
    empty.className = "event-list__message";
    empty.textContent = copy[selectedLanguage].empty;
    listElement.replaceChildren(empty);
    return;
  }

  listElement.replaceChildren(
    ...snapshot.events.map((event) => createRow(event, activeKeys)),
  );
  feedPanel.scrollTop = scrollTop;
}

function render(): void {
  const snapshot = snapshots[selectedLanguage];
  const activeKeys = selectedKeysFor(selectedLanguage);

  if (selections[selectedLanguage] && activeKeys.length === 0) {
    selections[selectedLanguage] = null;
    selectionsFromMap[selectedLanguage] = false;
  }

  renderIntroduction();
  renderList(new Set(activeKeys));
  map.setEvents(snapshot?.events ?? []);
}

function selectEvents(
  keys: string[],
  coordinateKey: string | null,
  fromMap: boolean,
): void {
  const snapshot = snapshots[selectedLanguage];
  if (!snapshot) return;

  const matching = snapshot.events.filter((event) => keys.includes(event.key));
  if (matching.length === 0) return;

  selections[selectedLanguage] =
    coordinateKey === null
      ? { kind: "row", key: matching[0]!.key }
      : { kind: "point", coordinateKey };
  selectionsFromMap[selectedLanguage] = fromMap;

  const activeKeys = new Set(selectedKeysFor(selectedLanguage));

  for (const row of listElement.querySelectorAll<HTMLButtonElement>(
    ".event-row",
  )) {
    const active = activeKeys.has(row.dataset.eventKey ?? "");
    row.setAttribute("aria-pressed", String(active));
    row.toggleAttribute("data-from-map", active && fromMap);
  }

  if (fromMap) {
    const row = [
      ...listElement.querySelectorAll<HTMLButtonElement>(".event-row"),
    ].find((item) => item.dataset.eventKey === matching[0]!.key);

    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } else {
    map.focusEvent(matching[0]!.key);
    if (window.matchMedia("(max-width: 900px)").matches) {
      mapPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function acceptLanguage(language: Language, value: unknown): void {
  if (
    !isRecord(value) ||
    typeof value.checkedAt !== "string" ||
    typeof value.feed !== "string" ||
    Number.isNaN(Date.parse(value.checkedAt))
  ) {
    return;
  }

  const previous = snapshots[language];
  if (
    previous &&
    Date.parse(value.checkedAt) < Date.parse(previous.checkedAt)
  ) {
    return;
  }

  try {
    if (previous && rawFeeds[language] === value.feed) {
      snapshots[language] = { ...previous, checkedAt: value.checkedAt };
      if (language === selectedLanguage) updateLastChecked();
      return;
    }

    const feed: unknown = JSON.parse(value.feed);
    const snapshot = parseEventSnapshot(feed, value.checkedAt);
    rawFeeds[language] = value.feed;
    snapshots[language] = snapshot;

    if (language === selectedLanguage) render();
  } catch {
    // A bad feed leaves this language's last successful view in place.
  }
}

async function refreshBoth(): Promise<void> {
  if (document.hidden || checkInFlight) return;
  checkInFlight = true;
  lastAttemptAt = Date.now();

  try {
    const response = await fetch("/api/events", {
      cache: "no-store",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });

    if (!response.ok) return;

    const result: unknown = await response.json();
    if (!isRecord(result)) return;

    // Each language is parsed and accepted independently.
    acceptLanguage("en", result.en);
    acceptLanguage("fr", result.fr);
  } catch {
    // Keep both last successful views and retry quietly.
  } finally {
    checkInFlight = false;
  }
}

for (const button of languageButtons) {
  const language = button.dataset.language;
  if (language !== "en" && language !== "fr") continue;

  button.addEventListener("click", () => {
    if (selectedLanguage === language) return;

    languageAnimation?.stop();
    if (visualLanguageTimer !== null) {
      window.clearTimeout(visualLanguageTimer);
      visualLanguageTimer = null;
    }

    const from = languageShape.getAttribute("d") ?? selectionShape(0, 46);
    const target =
      language === "fr" ? selectionShape(58, 46) : selectionShape(0, 46);

    selectedLanguage = language;
    rememberLanguage(language);
    render();

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      languageShape.setAttribute("d", target);
      languageSwitch.dataset.visualLanguage = language;
      languageAnimation = null;
      return;
    }

    const animation = animate(
      languageShape,
      { d: [from, selectionShape(0, 104), target] },
      {
        duration: LANGUAGE_MOTION_DURATION_S,
        times: [0, 0.48, 1],
        ease: [0.25, 0.75, 0.2, 1],
      },
    );

    languageAnimation = animation;
    visualLanguageTimer = window.setTimeout(() => {
      if (languageAnimation === animation) {
        languageSwitch.dataset.visualLanguage = language;
      }
      visualLanguageTimer = null;
    }, LANGUAGE_MOTION_DURATION_S * 480);

    void animation.finished
      .then(() => {
        if (languageAnimation !== animation) return;
        languageShape.setAttribute("d", target);
        languageSwitch.dataset.visualLanguage = language;
        languageAnimation = null;
      })
      .catch(() => {});
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;

  updateLastChecked();

  if (Date.now() - lastAttemptAt >= CHECK_INTERVAL_MS) {
    void refreshBoth();
  }
});

render();
void refreshBoth();

window.setInterval(() => void refreshBoth(), CHECK_INTERVAL_MS);
window.setInterval(updateLastChecked, 1000);
