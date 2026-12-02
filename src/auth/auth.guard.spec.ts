import {
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  ServiceUnavailableException,
  UnauthorizedException,
  Type,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureHttpApp } from '../configure-http-app';
import { IngestionService } from '../ingestion/ingestion.service';
import { PalAssessmentController } from '../pal-assessment/pal-assessment.controller';
import { PalAssessmentService } from '../pal-assessment/pal-assessment.service';
import { PalEnrolmentController } from '../pal-enrolment/pal-enrolment.controller';
import { PalEnrolmentService } from '../pal-enrolment/pal-enrolment.service';
import { PalFrameworkController } from '../pal-framework/pal-framework.controller';
import { PalFrameworkService } from '../pal-framework/pal-framework.service';
import { AuthenticatedRequest, AuthenticatedUser } from './authenticated-user';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { Public } from './public.decorator';

class PublicRoute {
  @Public()
  handler(this: void): void {}
}

describe('AuthGuard', () => {
  let guard: AuthGuard;
  let validateToken: jest.Mock;
  let configValues: Record<string, string>;

  const identity: AuthenticatedUser = {
    id: 'user-123',
    username: 'learner',
    stateCode: '07',
    role: 'student',
  };

  function makeContext(
    authorization?: string,
    handler: () => void = () => undefined,
    controller: Type<unknown> = class ProtectedRoute {},
  ): { context: ExecutionContext; request: AuthenticatedRequest } {
    const request = {
      headers: authorization ? { authorization } : {},
    } as unknown as AuthenticatedRequest;
    const context = {
      getHandler: () => handler,
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  beforeEach(() => {
    validateToken = jest.fn().mockResolvedValue(identity);
    configValues = { AUTH_ENABLED: 'true', NODE_ENV: 'test' };
    const authService = { validateToken } as unknown as AuthService;
    const configService = {
      get: (key: string, defaultValue?: string) =>
        configValues[key] ?? defaultValue,
    } as ConfigService;
    guard = new AuthGuard(new Reflector(), authService, configService);
  });

  describe('PAL API state authorization', () => {
    let app: INestApplication;
    const write = jest.fn();

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [
          PalFrameworkController,
          PalEnrolmentController,
          PalAssessmentController,
        ],
        providers: [
          { provide: APP_GUARD, useClass: AuthGuard },
          {
            provide: ConfigService,
            useValue: {
              get: (key: string) => (key === 'AUTH_ENABLED' ? 'true' : 'test'),
            },
          },
          {
            provide: AuthService,
            useValue: {
              validateToken: jest.fn().mockResolvedValue({
                id: 'state-01-user',
                username: 'state-01-user',
                stateCode: '01',
              }),
            },
          },
          { provide: PalFrameworkService, useValue: { register: write } },
          { provide: IngestionService, useValue: { submit: write } },
          { provide: PalEnrolmentService, useValue: { ingest: write } },
          { provide: PalAssessmentService, useValue: { ingest: write } },
        ],
      }).compile();
      app = moduleRef.createNestApplication();
      configureHttpApp(app);
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
    });

    it.each(['programs', 'enrolment', 'assessment'])(
      'rejects another state on /pal/%s before invoking the business service',
      async (route) => {
        write.mockClear();
        const response = await request(app.getHttpServer() as App)
          .post(`/api/v1/pal/${route}`)
          .set('Authorization', 'Bearer state-01-token')
          .send({ state_code: '02' })
          .expect(403);

        expect(response.body).toMatchObject({
          status: 'error',
          message: 'state_code must match the authenticated user state',
          errors: [
            {
              field: 'state_code',
              message: 'state_code must match the authenticated user state',
            },
          ],
        });
        expect(write).not.toHaveBeenCalled();
      },
    );
  });

  it('bypasses authentication only for an explicitly public route', async () => {
    const { context } = makeContext(
      undefined,
      PublicRoute.prototype.handler,
      PublicRoute,
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(validateToken).not.toHaveBeenCalled();
  });

  it('validates a Bearer token and attaches the authenticated identity', async () => {
    const token = 'opaque-token-12345';
    const { context, request } = makeContext(`Bearer ${token}`);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(validateToken).toHaveBeenCalledWith(token);
    expect(request.user).toEqual(identity);
  });

  it.each([
    ['01', '01'],
    ['07', ' 07 '],
    ['00', '00'],
  ])(
    'allows state %s to submit matching state_code %s',
    async (stateCode, state_code) => {
      validateToken.mockResolvedValue({ ...identity, stateCode });
      const { context, request } = makeContext('Bearer valid-token-123');
      request.body = { state_code };

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.user?.stateCode).toBe(stateCode);
    },
  );

  it.each([
    ['01', '02'],
    ['01', '00'],
    ['00', '01'],
  ])(
    'rejects state %s submitting state_code %s',
    async (stateCode, state_code) => {
      validateToken.mockResolvedValue({
        ...identity,
        stateCode,
        role: 'admin',
      });
      const { context, request } = makeContext('Bearer valid-token-123');
      request.body = { state_code };

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(request.user).toBeUndefined();
    },
  );

  it.each([
    ['missing', undefined],
    ['non-Bearer scheme', 'Basic token-value-123'],
    ['extra whitespace', 'Bearer  token-value-123'],
    ['trailing line break', 'Bearer token-value-123\n'],
    ['too-short token', 'Bearer short'],
  ])(
    'rejects a %s authorization header without upstream validation',
    async (_label, authorization) => {
      const { context } = makeContext(authorization);

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(validateToken).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['oversized', `Bearer ${'a'.repeat(4097)}`],
    ['invalid-character', 'Bearer token-value!'],
  ])(
    'rejects a %s token before contacting the auth service',
    async (_label, authorization) => {
      const { context } = makeContext(authorization);

      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(validateToken).not.toHaveBeenCalled();
    },
  );

  it('rejects tokens the auth service marks invalid or inactive', async () => {
    validateToken.mockResolvedValue(null);
    const { context } = makeContext('Bearer valid-token-123');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('returns 503 when auth validation is unavailable', async () => {
    validateToken.mockRejectedValue(
      new ServiceUnavailableException('Authentication service is unavailable'),
    );
    const { context } = makeContext('Bearer valid-token-123');

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('does not log the supplied token', async () => {
    const token = 'sensitive-test-token-12345';
    const logSpies = [
      jest.spyOn(console, 'log').mockImplementation(() => undefined),
      jest.spyOn(console, 'warn').mockImplementation(() => undefined),
      jest.spyOn(console, 'error').mockImplementation(() => undefined),
    ];
    const { context } = makeContext(`Bearer ${token}`);

    await guard.canActivate(context);

    for (const logSpy of logSpies) {
      expect(JSON.stringify(logSpy.mock.calls)).not.toContain(token);
      logSpy.mockRestore();
    }
  });

  it('attaches an identified test user when auth is explicitly disabled in test mode', async () => {
    configValues.AUTH_ENABLED = 'false';
    const { context, request } = makeContext();

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      id: 'test-user',
      username: 'test-user',
      stateCode: '00',
      role: 'test',
    });
    expect(validateToken).not.toHaveBeenCalled();
  });

  it('does not allow authentication to be disabled outside test mode', async () => {
    configValues.AUTH_ENABLED = 'false';
    configValues.NODE_ENV = 'development';
    const { context } = makeContext();

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(validateToken).not.toHaveBeenCalled();
  });
});
