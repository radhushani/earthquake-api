import axios from 'axios';
import { env } from '../config/env';
import { UpstreamServiceError } from '../utils/errors';
import { Earthquake, UsgsFeatureCollection } from '../models/earthquake.model';
import { logger } from '../utils/logger';

/**
 * Fetches the USGS "all_week" GeoJSON feed and returns the `count` most
 * recent earthquakes, flattened into our internal Earthquake shape.
 *
 * The feed is already sorted by time descending, but we sort defensively
 * since that ordering isn't a documented contract.
 */
export async function fetchRecentEarthquakes(count: number): Promise<Earthquake[]> {
  let data: UsgsFeatureCollection;
  try {
    const response = await axios.get<UsgsFeatureCollection>(env.USGS_FEED_URL, { timeout: 10_000 });
    data = response.data;
  } catch (err) {
    logger.error({ err }, 'Failed to fetch USGS feed');
    throw new UpstreamServiceError('Unable to fetch data from the USGS earthquake feed', {
      cause: err instanceof Error ? err.message : String(err),
    });
  }

  const sorted = [...data.features].sort((a, b) => b.properties.time - a.properties.time);

  return sorted.slice(0, count).map(
    (feature): Earthquake => ({
      id: feature.id,
      magnitude: feature.properties.mag,
      place: feature.properties.place,
      time: feature.properties.time,
      updated: feature.properties.updated,
      timezoneOffset: feature.properties.tz,
      url: feature.properties.url,
      detailUrl: feature.properties.detail,
      felt: feature.properties.felt,
      cdi: feature.properties.cdi,
      mmi: feature.properties.mmi,
      alert: feature.properties.alert,
      status: feature.properties.status,
      tsunami: feature.properties.tsunami,
      sig: feature.properties.sig,
      net: feature.properties.net,
      code: feature.properties.code,
      magType: feature.properties.magType,
      type: feature.properties.type,
      longitude: feature.geometry.coordinates[0],
      latitude: feature.geometry.coordinates[1],
      depth: feature.geometry.coordinates[2],
      gsi1pk: 'EARTHQUAKE',
    })
  );
}
