/** Shape we persist in DynamoDB — flattened from the USGS GeoJSON feature. */
export interface Earthquake {
  id: string; // USGS feature id — partition key
  magnitude: number | null;
  place: string | null;
  time: number; // epoch ms — used as GSI sort key for recency ordering
  updated: number;
  timezoneOffset: number | null;
  url: string;
  detailUrl: string;
  felt: number | null;
  cdi: number | null;
  mmi: number | null;
  alert: string | null;
  status: string;
  tsunami: number;
  sig: number;
  net: string;
  code: string;
  magType: string | null;
  type: string;
  longitude: number;
  latitude: number;
  depth: number;
  // Constant partition key for the "all earthquakes sorted by time" GSI.
  // See README/SCALING docs for rationale and its scaling limitations.
  gsi1pk: 'EARTHQUAKE';
}

/** Minimal typing for the subset of the USGS GeoJSON summary format we use. */
export interface UsgsFeatureCollection {
  type: 'FeatureCollection';
  metadata: { generated: number; url: string; title: string; count: number };
  features: UsgsFeature[];
}

export interface UsgsFeature {
  type: 'Feature';
  id: string;
  properties: {
    mag: number | null;
    place: string | null;
    time: number;
    updated: number;
    tz: number | null;
    url: string;
    detail: string;
    felt: number | null;
    cdi: number | null;
    mmi: number | null;
    alert: string | null;
    status: string;
    tsunami: number;
    sig: number;
    net: string;
    code: string;
    magType: string | null;
    type: string;
  };
  geometry: {
    type: 'Point';
    coordinates: [number, number, number]; // [lon, lat, depth]
  };
}

export interface EarthquakeFilters {
  minMagnitude?: number;
  maxMagnitude?: number;
  place?: string;
  startTime?: number; // epoch ms
  endTime?: number; // epoch ms
  alert?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  count: number;
  nextCursor: string | null;
}
