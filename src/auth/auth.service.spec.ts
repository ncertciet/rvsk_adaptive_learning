import { ServiceUnavailableException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { of, throwError } from 'rxjs';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let httpGet: jest.Mock;

  const makeResponse = (data: unknown): AxiosResponse<unknown> => ({
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: new AxiosHeaders() },
  });

  beforeEach(() => {
    httpGet = jest.fn();
    const httpService = { get: httpGet } as unknown as HttpService;
    const configService = {
      get: jest.fn().mockReturnValue('https://auth.example.test/'),
    } as unknown as ConfigService;
    service = new AuthService(httpService, configService);
  });

  it('validates the token with /auth/me and maps the identity', async () => {
    const token = 'header.payload-signature';
    httpGet.mockReturnValue(
      of(
        makeResponse({
          data: {
            is_active: true,
            id: 123,
            username: 'student-123',
            state_id: 7,
            role: 'teacher',
          },
        }),
      ),
    );

    await expect(service.validateToken(token)).resolves.toEqual({
      id: 123,
      username: 'student-123',
      stateCode: '07',
      role: 'teacher',
    });
    expect(httpGet).toHaveBeenCalledWith('https://auth.example.test/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10_000,
    });
  });

  it('uses state code 00 when state_id is absent', async () => {
    httpGet.mockReturnValue(
      of(
        makeResponse({
          data: { is_active: true, id: 'u-1', username: 'user' },
        }),
      ),
    );

    await expect(service.validateToken('valid-token-123')).resolves.toEqual({
      id: 'u-1',
      username: 'user',
      stateCode: '00',
    });
  });

  it('rejects inactive users', async () => {
    httpGet.mockReturnValue(of(makeResponse({ data: { is_active: false } })));

    await expect(service.validateToken('valid-token-123')).resolves.toBeNull();
  });

  it('treats a 401 from the auth service as an invalid token', async () => {
    const error = {
      isAxiosError: true,
      response: { status: 401 },
    } as unknown as AxiosError;
    httpGet.mockReturnValue(throwError(() => error));

    await expect(service.validateToken('valid-token-123')).resolves.toBeNull();
  });

  it.each([
    ['network failure', new Error('network failure')],
    [
      'unexpected upstream status',
      {
        isAxiosError: true,
        response: { status: 500 },
      } as unknown as AxiosError,
    ],
  ])('returns 503 for %s', async (_label, error) => {
    httpGet.mockReturnValue(throwError(() => error));

    await expect(
      service.validateToken('valid-token-123'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns 503 when the auth response does not match the confirmed contract', async () => {
    httpGet.mockReturnValue(of(makeResponse({ data: { is_active: true } })));

    await expect(
      service.validateToken('valid-token-123'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
