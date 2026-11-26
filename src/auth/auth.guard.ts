import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthenticatedRequest, AuthenticatedUser } from './authenticated-user';
import { AuthService } from './auth.service';
import { PUBLIC_ROUTE_KEY } from './public.decorator';

const TEST_USER: AuthenticatedUser = {
  id: 'test-user',
  username: 'test-user',
  stateCode: '00',
  role: 'test',
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      PUBLIC_ROUTE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (this.config.get<string>('AUTH_ENABLED', 'true') === 'false') {
      if (this.config.get<string>('NODE_ENV') !== 'test') {
        throw new ServiceUnavailableException(
          'Authentication can only be disabled in tests',
        );
      }
      request.user = { ...TEST_USER };
      return true;
    }

    const authorization = request.headers.authorization;
    const match =
      typeof authorization === 'string'
        ? /^Bearer ([A-Za-z0-9._=-]+)$/.exec(authorization)
        : null;
    if (!match || match[0] !== authorization) {
      throw new UnauthorizedException('A valid Bearer token is required');
    }

    const token = match[1];
    if (
      token.length < 10 ||
      token.length > 4096 ||
      !/^[A-Za-z0-9._=-]+$/.test(token)
    ) {
      throw new UnauthorizedException('Bearer token format is invalid');
    }

    const user = await this.authService.validateToken(token);
    if (!user) {
      throw new UnauthorizedException('Bearer token is invalid or inactive');
    }

    const body: unknown = request.body;
    if (
      typeof body === 'object' &&
      body !== null &&
      'state_code' in body &&
      typeof body.state_code === 'string' &&
      body.state_code.trim() !== user.stateCode
    ) {
      throw new ForbiddenException({
        message: 'state_code must match the authenticated user state',
        errors: [
          {
            field: 'state_code',
            message: 'state_code must match the authenticated user state',
          },
        ],
      });
    }

    request.user = user;
    return true;
  }
}
