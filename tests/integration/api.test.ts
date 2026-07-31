import request from 'supertest';
import { mockClient } from 'aws-sdk-client-mock';
import { QueryCommand, BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../../src/config/dynamo';
import { createApp } from '../../src/app';
import axios from 'axios';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const ddbMock = mockClient(ddb);
const app = createApp();

describe('Earthquake API integration', () => {
  beforeEach(() => {
    ddbMock.reset();
  });

  describe('GET /health', () => {
    it('returns 200 ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
    });
  });

  describe('POST /api/auth/token', () => {
    it('issues a JWT for valid demo credentials', async () => {
      const res = await request(app)
        .post('/api/auth/token')
        .send({ username: 'admin', password: 'admin123' });

      expect(res.status).toBe(200);
      expect(res.body.token).toEqual(expect.any(String));
    });

    it('returns 401 for invalid credentials', async () => {
      const res = await request(app)
        .post('/api/auth/token')
        .send({ username: 'admin', password: 'wrong' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UnauthorizedError');
    });

    it('returns 400 when the body fails validation', async () => {
      const res = await request(app).post('/api/auth/token').send({ username: '' });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('ValidationError');
    });
  });

  describe('GET /api/earthquakes', () => {
    it('returns a paginated list without requiring auth', async () => {
      ddbMock.on(QueryCommand).resolves({ Items: [], LastEvaluatedKey: undefined });

      const res = await request(app).get('/api/earthquakes').query({ limit: 5 });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], count: 0, nextCursor: null });
    });

    it('rejects an invalid limit with 400', async () => {
      const res = await request(app).get('/api/earthquakes').query({ limit: 999 });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/earthquakes/sync', () => {
    it('requires authentication', async () => {
      const res = await request(app).post('/api/earthquakes/sync');
      expect(res.status).toBe(401);
    });

    it('fetches from USGS and stores results when authenticated', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: {
          type: 'FeatureCollection',
          metadata: { generated: Date.now(), url: '', title: 'test', count: 1 },
          features: [
            {
              type: 'Feature',
              id: 'us1',
              properties: {
                mag: 5.1,
                place: 'Somewhere',
                time: Date.now(),
                updated: Date.now(),
                tz: null,
                url: 'https://example.com',
                detail: 'https://example.com/detail',
                felt: null,
                cdi: null,
                mmi: null,
                alert: null,
                status: 'reviewed',
                tsunami: 0,
                sig: 500,
                net: 'us',
                code: 'us1',
                magType: 'mw',
                type: 'earthquake',
              },
              geometry: { type: 'Point', coordinates: [1, 2, 3] },
            },
          ],
        },
      });
      ddbMock.on(BatchWriteCommand).resolves({ UnprocessedItems: {} });

      const loginRes = await request(app)
        .post('/api/auth/token')
        .send({ username: 'admin', password: 'admin123' });
      const token = loginRes.body.token;

      const res = await request(app)
        .post('/api/earthquakes/sync')
        .set('Authorization', `Bearer ${token}`)
        .query({ count: 1 });

      expect(res.status).toBe(200);
      expect(res.body.stored).toBe(1);
    });

    it('returns 502 when the USGS feed is unreachable', async () => {
      mockedAxios.get.mockRejectedValueOnce(new Error('timeout'));

      const loginRes = await request(app)
        .post('/api/auth/token')
        .send({ username: 'admin', password: 'admin123' });
      const token = loginRes.body.token;

      const res = await request(app)
        .post('/api/earthquakes/sync')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(502);
      expect(res.body.error).toBe('UpstreamServiceError');
    });
  });

  describe('GET /api/analytics/requests', () => {
    it('requires authentication', async () => {
      const res = await request(app)
        .get('/api/analytics/requests')
        .query({ startDate: '2026-07-01', endDate: '2026-07-25' });
      expect(res.status).toBe(401);
    });

    it('validates date range ordering', async () => {
      const loginRes = await request(app)
        .post('/api/auth/token')
        .send({ username: 'admin', password: 'admin123' });
      const token = loginRes.body.token;

      const res = await request(app)
        .get('/api/analytics/requests')
        .set('Authorization', `Bearer ${token}`)
        .query({ startDate: '2026-07-25', endDate: '2026-07-01' });

      expect(res.status).toBe(400);
    });
  });

  describe('404 handling', () => {
    it('returns a JSON 404 for unknown routes', async () => {
      const res = await request(app).get('/api/does-not-exist');
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('NotFound');
    });
  });
});
