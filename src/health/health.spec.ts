import {
  Controller,
  Get,
  Global,
  INestApplication,
  Logger,
  Module,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AuthModule } from '../auth/auth.module';
import { AuthService } from '../auth/auth.service';
import { configureHttpApp } from '../configure-http-app';
import { HealthModule } from './health.module';

const query = jest.fn<Promise<unknown>, [string]>();

@Global()
@Module({
  providers: [{ provide: DataSource, useValue: { query } }],
  exports: [DataSource],
})
class TestDatabaseModule {}

@Controller('protected')
class ProtectedController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}

function expectHealth(body: unknown, status: 'up' | 'down'): void {
  const { timestamp } = body as { timestamp: string };
  expect(timestamp).toEqual(expect.any(String));
  expect(body).toEqual({
    status,
    components: [
      { name: 'application', status: 'up' },
      { name: 'database', status },
    ],
    timestamp,
  });
  expect(new Date(timestamp).toISOString()).toBe(timestamp);
  expect(Math.abs(Date.now() - Date.parse(timestamp))).toBeLessThan(5000);
}

describe('Health API', () => {
  let app: INestApplication;
  const validateToken = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        TestDatabaseModule,
        AuthModule,
        HealthModule,
      ],
      controllers: [ProtectedController],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: string) => {
          if (key === 'AUTH_ENABLED') return 'true';
          if (key === 'API_PREFIX') return 'api/v2';
          return undefined;
        },
      })
      .overrideProvider(AuthService)
      .useValue({ validateToken })
      .compile();
    app = moduleRef.createNestApplication();
    configureHttpApp(app, app.get(ConfigService).get<string>('API_PREFIX'));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    query.mockReset().mockResolvedValue([{ '?column?': 1 }]);
  });

  it('reports database connectivity without authentication while protected routes remain guarded', async () => {
    const response = await request(app.getHttpServer() as App)
      .get('/api/v2/health')
      .expect(200);
    expectHealth(response.body, 'up');
    expect(query).toHaveBeenCalledWith('SELECT 1');
    await request(app.getHttpServer() as App)
      .get('/api/v2/protected')
      .expect(401);
    expect(validateToken).not.toHaveBeenCalled();
    await request(app.getHttpServer() as App)
      .get('/api/v1/health')
      .expect(404);
  });

  it('returns 503 without exposing database errors and recovers after a failed check', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    try {
      query.mockRejectedValueOnce(new Error('database connection secret'));
      const failure = await request(app.getHttpServer() as App)
        .get('/api/v2/health')
        .expect(503);
      expectHealth(failure.body, 'down');
      expect(JSON.stringify(failure.body)).not.toContain('secret');
      expect(logError).toHaveBeenCalledWith(
        'Database health check failed',
        expect.stringContaining('database connection secret'),
      );
      const recovery = await request(app.getHttpServer() as App)
        .get('/api/v2/health')
        .expect(200);
      expectHealth(recovery.body, 'up');
    } finally {
      logError.mockRestore();
    }
  });

  it('documents the health endpoint in Swagger', async () => {
    const response = await request(app.getHttpServer() as App)
      .get('/api-docs-json')
      .expect(200);
    expect(response.body).toHaveProperty('paths./api/v2/health.get');
    expect(response.body).toHaveProperty(
      'paths./api/v2/health.get.responses.503',
    );
  });
});
