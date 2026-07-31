import { Request, Response } from 'express';
import { fetchRecentEarthquakes } from '../services/usgs.service';
import { storeEarthquakes, listEarthquakes } from '../services/earthquake.service';
import { listQuerySchema, syncQuerySchema } from '../utils/validation';
import { EarthquakeFilters } from '../models/earthquake.model';

export async function syncEarthquakes(req: Request, res: Response): Promise<void> {
  const { count } = syncQuerySchema.parse(req.query);

  const earthquakes = await fetchRecentEarthquakes(count);
  const { stored, failed } = await storeEarthquakes(earthquakes);

  const averageMagnitude = average(earthquakes.map((e) => e.magnitude).filter(isNumber));
  res.locals.logMeta = { resultCount: stored, failed, averageMagnitude };

  res.status(200).json({
    message: `Fetched and stored ${stored} earthquakes`,
    requested: count,
    stored,
    // Non-zero when DynamoDB kept returning UnprocessedItems until retries ran
    // out — surfaced so a partial write can't be mistaken for a clean success.
    failed,
  });
}

export async function listEarthquakesHandler(req: Request, res: Response): Promise<void> {
  const query = listQuerySchema.parse(req.query);

  const filters: EarthquakeFilters = {
    minMagnitude: query.minMagnitude,
    maxMagnitude: query.maxMagnitude,
    place: query.place,
    alert: query.alert,
    startTime: query.startTime,
    endTime: query.endTime,
  };

  const result = await listEarthquakes(filters, query.cursor, query.limit);

  const averageMagnitude = average(result.items.map((e) => e.magnitude).filter(isNumber));
  res.locals.logMeta = { resultCount: result.count, averageMagnitude, filters };

  res.status(200).json(result);
}

function isNumber(value: number | null): value is number {
  return typeof value === 'number';
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(2));
}
