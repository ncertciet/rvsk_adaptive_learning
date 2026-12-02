import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();

    if (
      exception instanceof Error &&
      'type' in exception &&
      exception.type === 'entity.too.large'
    ) {
      exception = new HttpException(
        'Request body exceeds the allowed size',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const body = exception.getResponse();
      const bodyObject =
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)
          : {};
      const message =
        statusCode >= 500
          ? 'Unexpected server error'
          : typeof bodyObject.message === 'string'
            ? bodyObject.message
            : statusCode === 400
              ? 'Validation failed'
              : exception.message;
      const errors =
        statusCode >= 500
          ? [{ field: 'request', message: 'Unexpected server error' }]
          : Array.isArray(bodyObject.errors)
            ? bodyObject.errors
            : Array.isArray(bodyObject.message)
              ? bodyObject.message.map((error) => ({
                  field: 'request',
                  message: String(error),
                }))
              : [
                  {
                    field: 'request',
                    message:
                      typeof bodyObject.message === 'string'
                        ? bodyObject.message
                        : exception.message,
                  },
                ];

      const logMessage = `${request.method} ${request.path} returned ${statusCode}: ${message}`;
      if (statusCode >= 500) {
        this.logger.error(
          logMessage,
          exception instanceof Error ? exception.stack : undefined,
        );
      } else {
        this.logger.warn(logMessage);
      }

      response.status(statusCode).json({
        status: 'error',
        message,
        errors,
        path: request.path,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const errorType = exception instanceof Error ? exception.name : 'Unknown';
    this.logger.error(
      `Unexpected ${errorType} while handling ${request.method} ${request.path}`,
      exception instanceof Error ? exception.stack : undefined,
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      status: 'error',
      message: 'Unexpected server error',
      errors: [{ field: 'request', message: 'Unexpected server error' }],
      path: request.path,
      timestamp: new Date().toISOString(),
    });
  }
}
