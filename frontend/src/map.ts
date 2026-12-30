import "maplibre-gl/dist/maplibre-gl.css";

import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { Protocol } from "pmtiles";
import type { FeatureCollection } from "geojson";
import type { EventGeometry, TrafficEvent } from "./events";

const SOURCE_ID = "traffic-events";

type EventProperties = {
  key: string;
  shape: "point" | "line";
  color: string;
};

type EventCollection = FeatureCollection<EventGeometry, EventProperties>;

type PointGroup = {
  coordinateKey: string;
  keys: string[];
};

const protocol = new Protocol();
maplibregl.setWorkerUrl(workerUrl);
maplibregl.addProtocol("pmtiles", protocol.tile);

function colorFor(type: string): string {
  if (type === "INCIDENT") return "#E34B42";
  if (type === "CONSTRUCTION") return "#F4C247";
  return "#EB8A36";
}

function mapData(events: TrafficEvent[]): {
  collection: EventCollection;
  pointGroups: Map<string, PointGroup>;
} {
  const features: EventCollection["features"] = [];
  const groupsByCoordinate = new Map<string, PointGroup>();
  const pointGroups = new Map<string, PointGroup>();

  for (const event of events) {
    const geometry = event.geometry;
    if (geometry === null) continue;

    if (geometry.type === "Point") {
      const coordinateKey = JSON.stringify(geometry.coordinates);
      const existing = groupsByCoordinate.get(coordinateKey);

      if (existing) {
        existing.keys.push(event.key);
        continue;
      }

      const group: PointGroup = {
        coordinateKey,
        keys: [event.key],
      };
      groupsByCoordinate.set(coordinateKey, group);
      pointGroups.set(event.key, group);
    }

    features.push({
      type: "Feature",
      geometry,
      properties: {
        key: event.key,
        shape: geometry.type === "Point" ? "point" : "line",
        color: colorFor(event.type),
      },
    });
  }

  return {
    collection: { type: "FeatureCollection", features },
    pointGroups,
  };
}

function positions(event: TrafficEvent): [number, number][] {
  if (event.geometry === null) return [];

  if (event.geometry.type === "Point") {
    return [[event.geometry.coordinates[0]!, event.geometry.coordinates[1]!]];
  }

  return event.geometry.coordinates.flatMap((line) =>
    line.map((position): [number, number] => [position[0]!, position[1]!]),
  );
}

function boundsFor(events: TrafficEvent[]): maplibregl.LngLatBounds {
  const bounds = new maplibregl.LngLatBounds();

  for (const event of events) {
    for (const position of positions(event)) {
      bounds.extend(position);
    }
  }

  return bounds;
}

function quietBaseMap(map: maplibregl.Map): void {
  const hiddenLayers = [
    "address_label",
    "roads_oneway",
    "pois",
    "water_waterway_label",
    "water_label_ocean",
    "water_label_lakes",
    "earth_label_islands",
  ];

  for (const layerId of hiddenLayers) {
    map.setLayoutProperty(layerId, "visibility", "none");
  }
}

export function createEventMap(
  container: HTMLElement,
  onSelect: (keys: string[], coordinateKey: string | null) => void,
) {
  const map = new maplibregl.Map({
    container,
    style: "/map-style.json",
    center: [-75.695, 45.421],
    zoom: 13.9,
  });

  let ready = false;
  let currentEvents: TrafficEvent[] = [];
  let pointGroups = new Map<string, PointGroup>();
  let pendingFocus: string | null = null;

  function sync(): void {
    if (!ready) return;

    const source = map.getSource(SOURCE_ID) as GeoJSONSource;
    const data = mapData(currentEvents);
    pointGroups = data.pointGroups;
    void source.setData(data.collection);
  }

  function focusEvent(key: string): void {
    const event = currentEvents.find((item) => item.key === key);
    if (!event || !event.geometry) return;

    if (!ready) {
      pendingFocus = key;
      return;
    }

    if (event.geometry.type === "Point") {
      map.flyTo({
        center: positions(event)[0]!,
        zoom: Math.max(map.getZoom(), 13),
        duration: 650,
      });
      return;
    }

    map.fitBounds(boundsFor([event]), {
      padding: 80,
      maxZoom: 14,
      duration: 650,
    });
  }

  map.on("load", () => {
    quietBaseMap(map);

    map.addSource(SOURCE_ID, {
      type: "geojson",
      data: mapData([]).collection,
    });

    map.addLayer(
      {
        id: "event-line-outline",
        type: "line",
        source: SOURCE_ID,
        filter: ["==", ["get", "shape"], "line"],
        paint: {
          "line-color": "#222222",
          "line-width": 6,
        },
      },
      "roads_labels_minor",
    );

    map.addLayer(
      {
        id: "event-lines",
        type: "line",
        source: SOURCE_ID,
        filter: ["==", ["get", "shape"], "line"],
        paint: {
          "line-color": ["get", "color"],
          "line-width": 3,
        },
      },
      "roads_labels_minor",
    );

    map.addLayer({
      id: "event-points",
      type: "circle",
      source: SOURCE_ID,
      filter: ["==", ["get", "shape"], "point"],
      paint: {
        "circle-color": ["get", "color"],
        "circle-radius": 5,
        "circle-stroke-color": "#222222",
        "circle-stroke-width": 1,
      },
    });

    const selectableLayers = ["event-points", "event-lines"];

    map.on("click", (event) => {
      const hits = map.queryRenderedFeatures(event.point, {
        layers: selectableLayers,
      });
      const hit =
        hits.find((feature) => feature.layer.id === "event-points") ?? hits[0];
      const key = hit?.properties.key;
      if (typeof key !== "string") return;

      const group = pointGroups.get(key);
      if (group) {
        onSelect(group.keys, group.coordinateKey);
      } else {
        onSelect([key], null);
      }
    });

    map.on("mousemove", (event) => {
      const hits = map.queryRenderedFeatures(event.point, {
        layers: selectableLayers,
      });
      map.getCanvas().style.cursor = hits.length > 0 ? "pointer" : "";
    });
    map.on("mouseout", () => {
      map.getCanvas().style.cursor = "";
    });

    ready = true;
    sync();

    if (pendingFocus) {
      focusEvent(pendingFocus);
      pendingFocus = null;
    }
  });

  const resizeObserver = new ResizeObserver(() => map.resize());
  resizeObserver.observe(container);

  return {
    setEvents(events: TrafficEvent[]): void {
      currentEvents = events;
      sync();
    },

    focusEvent,
  };
}
