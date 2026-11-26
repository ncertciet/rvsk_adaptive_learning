import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';
import { Public } from '../auth/public.decorator';
import { HealthResult, HealthService } from './health.service';

const healthSchema = {
  type: 'object' as const,
  required: ['status', 'components', 'timestamp'],
  properties: {
    status: { type: 'string' as const, enum: ['up', 'down'] },
    components: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        required: ['name', 'status'],
        properties: {
          name: { type: 'string' as const, enum: ['application', 'database'] },
          status: { type: 'string' as const, enum: ['up', 'down'] },
        },
      },
    },
    timestamp: { type: 'string' as const, format: 'date-time' },
  },
};

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly service: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Check API and database connectivity' })
  @ApiOkResponse({
    description: 'The API is running and the database is reachable.',
    schema: {
      ...healthSchema,
      example: {
        status: 'up',
        components: [
          { name: 'application', status: 'up' },
          { name: 'database', status: 'up' },
        ],
        timestamp: '2026-11-26T06:27:20.302Z',
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'The database health check failed.',
    schema: {
      ...healthSchema,
      example: {
        status: 'down',
        components: [
          { name: 'application', status: 'up' },
          { name: 'database', status: 'down' },
        ],
        timestamp: '2026-11-26T06:27:20.302Z',
      },
    },
  })
  async check(
    @Res({ passthrough: true }) response: Response,
  ): Promise<HealthResult> {
    const result = await this.service.check();
    if (result.status === 'down') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
