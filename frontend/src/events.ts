import type { MultiLineString, Point } from "geojson";

export type EventGeometry = Point | MultiLineString;

export type ScheduleRange = {
  start: string;
  end: string;
};

export type TrafficEvent = {
  key: string;
  type: string;
  updated: string;
  geometry: EventGeometry | null;
  location: string;
  impact: string;
  schedule: ScheduleRange[];
};

export type EventSnapshot = {
  checkedAt: string;
  events: TrafficEvent[];
};

// Trim recognizable dates and clock times from City prose; schedule supplies dates.
const TEMPORAL_TEXT =
  /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}(?:am|pm)?\b|\b\d{1,2}h\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b(?:january|february|march|april|may|june|july|august|september|october|november|december|janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+\d{1,4}(?:st|nd|rd|th|er)?\b|\b\d{1,2}(?:st|nd|rd|th|er)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\b/i;

const LOCATION_ACRONYMS = new Set(["MTO", "LRT", "TLR", "PC", "FP"]);

function softenCityCaps(text: string): string {
  return text.replace(/\p{L}+/gu, (word) => {
    if (
      word.length < 2 ||
      word !== word.toUpperCase() ||
      LOCATION_ACRONYMS.has(word)
    ) {
      return word;
    }

    return word[0] + word.slice(1).toLowerCase();
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPosition(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === "number" &&
    Number.isFinite(value[0]) &&
    typeof value[1] === "number" &&
    Number.isFinite(value[1])
  );
}

function readGeometry(value: unknown): EventGeometry | null {
  if (!isRecord(value)) return null;

  if (value.type === "Point" && isPosition(value.coordinates)) {
    return value as unknown as Point;
  }

  if (
    value.type === "MultiLineString" &&
    Array.isArray(value.coordinates) &&
    value.coordinates.length > 0 &&
    value.coordinates.every(
      (line) =>
        Array.isArray(line) && line.length >= 2 && line.every(isPosition),
    )
  ) {
    return value as unknown as MultiLineString;
  }

  return null;
}

function readSchedule(value: unknown): ScheduleRange[] {
  if (!Array.isArray(value)) return [];

  const ranges = value.flatMap((entry): ScheduleRange[] => {
    if (
      !isRecord(entry) ||
      typeof entry.startDateTime !== "string" ||
      typeof entry.endDateTime !== "string"
    ) {
      return [];
    }

    return [{ start: entry.startDateTime, end: entry.endDateTime }];
  });

  const unique = new Map<string, ScheduleRange>();

  for (const range of ranges) {
    unique.set(`${range.start}\u0000${range.end}`, range);
  }

  return [...unique.values()].sort(
    (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end),
  );
}

function withoutTemporalText(text: string): string {
  const match = TEMPORAL_TEXT.exec(text);
  const prefix = match ? text.slice(0, match.index) : text;

  return prefix
    .replace(
      /(?:[,;]?\s*(?:from|until|through|to|du|de|au|à|jusqu['’]au))?[\s,;:.–-]*$/i,
      "",
    )
    .trim();
}

function firstSentence(text: string): string {
  return text.split(/(?<=[.!?])\s+/u, 1)[0] ?? "";
}

function fallbackImpact(headline: string, message: string): string {
  const dateFree =
    withoutTemporalText(firstSentence(message))
      .split(/\s+(?:due to|en raison de|à cause de)\s+/i, 1)[0]
      ?.trim() ?? "";

  if (!dateFree) return "";

  if (dateFree.toLocaleLowerCase().startsWith(headline.toLocaleLowerCase())) {
    return dateFree.slice(headline.length).trim() || dateFree;
  }

  return dateFree;
}

function displayText(
  headline: string,
  message: string,
  lanes: unknown,
  mainStreet: unknown,
  source: unknown,
): { location: string; impact: string } {
  let locationText = headline;
  let work = "";

  if (source === "MTO") {
    const separator = headline.lastIndexOf(" - ");

    if (separator > 0) {
      locationText = headline.slice(0, separator);
      work = withoutTemporalText(headline.slice(separator + 3));
    }
  }

  const location = softenCityCaps(
    withoutTemporalText(locationText) ||
      (typeof mainStreet === "string" ? withoutTemporalText(mainStreet) : ""),
  );
  const laneText = typeof lanes === "string" ? withoutTemporalText(lanes) : "";
  const impact =
    [work, laneText].filter(Boolean).join(" · ") ||
    fallbackImpact(headline, message);

  return { location, impact };
}

function readFeature(value: unknown): TrafficEvent {
  if (
    !isRecord(value) ||
    value.type !== "Feature" ||
    !isRecord(value.properties)
  ) {
    throw new Error("Invalid event feature");
  }

  const properties = value.properties;
  const id = properties.id;
  const type = properties.eventType;
  const updated = properties.updated;
  const headline = properties.headline;
  const message = properties.message;

  if (
    typeof id !== "number" ||
    !Number.isInteger(id) ||
    typeof type !== "string" ||
    typeof updated !== "string" ||
    typeof headline !== "string" ||
    typeof message !== "string"
  ) {
    throw new Error("Missing event fields");
  }

  const { location, impact } = displayText(
    headline,
    message,
    properties.lanes,
    properties.mainStreet,
    properties.generation_source,
  );

  return {
    key: `${type}:${id}`,
    type,
    updated,
    geometry: readGeometry(value.geometry),
    location,
    impact,
    schedule: readSchedule(properties.schedule),
  };
}

export function parseEventSnapshot(
  feed: unknown,
  checkedAt: string | null,
): EventSnapshot {
  if (
    !checkedAt ||
    Number.isNaN(Date.parse(checkedAt)) ||
    !isRecord(feed) ||
    feed.type !== "FeatureCollection" ||
    !Array.isArray(feed.features)
  ) {
    throw new Error("Invalid event snapshot");
  }

  const keys = new Set<string>();
  const events: TrafficEvent[] = [];

  for (const value of feed.features) {
    const event = readFeature(value);

    if (keys.has(event.key)) {
      throw new Error("Duplicate event");
    }

    keys.add(event.key);
    events.push(event);
  }

  events.sort(
    (a, b) => b.updated.localeCompare(a.updated) || a.key.localeCompare(b.key),
  );

  return { checkedAt, events };
}
