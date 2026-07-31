import axios from 'axios';
import { fetchRecentEarthquakes } from '../../src/services/usgs.service';
import { UpstreamServiceError } from '../../src/utils/errors';
import { UsgsFeatureCollection } from '../../src/models/earthquake.model';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

function makeFeature(id: string, time: number, mag: number) {
  return {
    type: 'Feature' as const,
    id,
    properties: {
      mag,
      place: `${mag}km somewhere`,
      time,
      updated: time,
      tz: null,
      url: `https://example.com/${id}`,
      detail: `https://example.com/detail/${id}`,
      felt: null,
      cdi: null,
      mmi: null,
      alert: null,
      status: 'reviewed',
      tsunami: 0,
      sig: 100,
      net: 'us',
      code: id,
      magType: 'ml',
      type: 'earthquake',
    },
    geometry: { type: 'Point' as const, coordinates: [1, 2, 3] as [number, number, number] },
  };
}

describe('fetchRecentEarthquakes', () => {
  it('sorts by time descending and limits to the requested count', async () => {
    const feed: UsgsFeatureCollection = {
      type: 'FeatureCollection',
      metadata: { generated: Date.now(), url: '', title: 'test', count: 3 },
      features: [makeFeature('a', 1000, 1.0), makeFeature('b', 3000, 3.0), makeFeature('c', 2000, 2.0)],
    };
    mockedAxios.get.mockResolvedValueOnce({ data: feed });

    const result = await fetchRecentEarthquakes(2);

    expect(result).toHaveLength(2);
    expect(result.map((e) => e.id)).toEqual(['b', 'c']); // most recent first
    expect(result[0].magnitude).toBe(3.0);
    expect(result[0].gsi1pk).toBe('EARTHQUAKE');
  });

  it('throws an UpstreamServiceError when the USGS feed request fails', async () => {
    mockedAxios.get.mockRejectedValueOnce(new Error('network down'));

    await expect(fetchRecentEarthquakes(10)).rejects.toThrow(UpstreamServiceError);
  });
});
