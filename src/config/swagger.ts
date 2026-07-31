import swaggerJsdoc from 'swagger-jsdoc';
import { env } from './env';

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Earthquake API',
      version: '1.0.0',
      description:
        'Backend API that syncs USGS earthquake data into DynamoDB and serves it to a React SPA, ' +
        'with built-in request analytics.',
    },
    servers: [{ url: `http://localhost:${env.PORT}`, description: 'Local server' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        Earthquake: {
          type: 'object',
          properties: {
            id: { type: 'string', example: 'us7000abcd' },
            magnitude: { type: 'number', example: 4.2 },
            place: { type: 'string', example: '10km SW of Ridgecrest, CA' },
            time: { type: 'integer', description: 'Epoch millis of event time', example: 1720000000000 },
            updated: { type: 'integer', example: 1720000500000 },
            timezoneOffset: { type: 'integer', nullable: true },
            url: { type: 'string' },
            detailUrl: { type: 'string' },
            felt: { type: 'integer', nullable: true },
            cdi: { type: 'number', nullable: true },
            mmi: { type: 'number', nullable: true },
            alert: { type: 'string', nullable: true },
            status: { type: 'string' },
            tsunami: { type: 'integer' },
            sig: { type: 'integer' },
            net: { type: 'string' },
            code: { type: 'string' },
            magType: { type: 'string' },
            type: { type: 'string', example: 'earthquake' },
            longitude: { type: 'number' },
            latitude: { type: 'number' },
            depth: { type: 'number' },
          },
        },
        Error: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            message: { type: 'string' },
            details: { type: 'object', nullable: true },
          },
        },
      },
    },
  },
  apis: ['./src/routes/*.ts'],
};

export const openapiSpec = swaggerJsdoc(options);
