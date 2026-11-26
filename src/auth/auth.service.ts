import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { AuthenticatedUser } from './authenticated-user';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidUserId(value: unknown): value is string | number {
  return (
    (typeof value === 'string' && value.trim().length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

@Injectable()
export class AuthService {
  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async validateToken(token: string): Promise<AuthenticatedUser | null> {
    const baseUrl = this.configService
      .get<string>('AUTH_BASE_URL')
      ?.replace(/\/+$/, '');
    if (!baseUrl) {
      throw new ServiceUnavailableException(
        'Authentication service is not configured',
      );
    }

    let responseData: unknown;
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
          timeout: 10_000,
        }),
      );
      responseData = response.data;
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 401) {
        return null;
      }
      throw new ServiceUnavailableException(
        'Authentication service is unavailable',
      );
    }

    const data = isRecord(responseData) ? responseData.data : undefined;
    if (!isRecord(data)) {
      throw new ServiceUnavailableException(
        'Authentication service returned an unexpected response',
      );
    }
    if (data.is_active === false) {
      return null;
    }
    if (
      data.is_active !== true ||
      !isValidUserId(data.id) ||
      typeof data.username !== 'string' ||
      data.username.trim().length === 0
    ) {
      throw new ServiceUnavailableException(
        'Authentication service returned an unexpected response',
      );
    }

    const stateId = data.state_id;
    if (
      stateId !== undefined &&
      stateId !== null &&
      (typeof stateId !== 'number' ||
        !Number.isInteger(stateId) ||
        stateId < 0 ||
        stateId > 99)
    ) {
      throw new ServiceUnavailableException(
        'Authentication service returned an unexpected response',
      );
    }
    if (data.role !== undefined && typeof data.role !== 'string') {
      throw new ServiceUnavailableException(
        'Authentication service returned an unexpected response',
      );
    }

    return {
      id: data.id,
      username: data.username,
      stateCode:
        stateId === undefined || stateId === null
          ? '00'
          : String(stateId).padStart(2, '0'),
      ...(typeof data.role === 'string' ? { role: data.role } : {}),
    };
  }
}
