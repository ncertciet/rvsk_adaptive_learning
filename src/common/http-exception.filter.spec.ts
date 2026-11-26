import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  let filter: HttpExceptionFilter;
  let response: { status: jest.Mock; json: jest.Mock };
  let request: { method: string; path: string };
  let host: ArgumentsHost;

  beforeEach(() => {
    Logger.overrideLogger(false);
    filter = new HttpExceptionFilter();
    response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    request = { method: 'POST', path: '/api/v1/pal/assessment' };
    host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;
  });

  afterEach(() => {
    Logger.overrideLogger(true);
  });

  it('preserves structured validation errors for HTTP exceptions', () => {
    filter.catch(
      new BadRequestException({
        message: 'Validation failed',
        errors: [{ field: 'score', message: 'must be numeric' }],
      }),
      host,
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'error',
        message: 'Validation failed',
        errors: [{ field: 'score', message: 'must be numeric' }],
        path: request.path,
      }),
    );
  });

  it('maps validation message arrays into request errors', () => {
    filter.catch(new BadRequestException(['field is required']), host);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Validation failed',
        errors: [{ field: 'request', message: 'field is required' }],
      }),
    );
  });

  it('uses a generic validation message for string response bodies', () => {
    filter.catch(new HttpException('invalid payload', 400), host);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Validation failed',
        errors: [{ field: 'request', message: 'invalid payload' }],
      }),
    );
  });

  it('uses the exception message for non-validation HTTP errors', () => {
    filter.catch(new NotFoundException(), host);
    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Not Found',
        errors: [{ field: 'request', message: 'Not Found' }],
      }),
    );
  });

  it('returns a generic body for HTTP 5xx without exposing internal details', () => {
    filter.catch(
      new InternalServerErrorException('database password should not leak'),
      host,
    );
    expect(response.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(response.json.mock.calls)).not.toContain(
      'database password',
    );
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Unexpected server error' }),
    );
  });

  it.each([new Error('secret query'), 'unexpected failure', null])(
    'hides unexpected exceptions from the response',
    (exception) => {
      filter.catch(exception, host);
      expect(response.status).toHaveBeenCalledWith(500);
      expect(response.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Unexpected server error',
          errors: [{ field: 'request', message: 'Unexpected server error' }],
        }),
      );
      expect(JSON.stringify(response.json.mock.calls)).not.toContain(
        'secret query',
      );
    },
  );
});
