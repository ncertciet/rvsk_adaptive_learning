import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthenticatedRequest } from '../auth/authenticated-user';
import { IngestionService } from './ingestion.service';

@ApiTags('PAL ingestion')
@ApiBearerAuth('bearer')
@Controller('pal/submissions')
export class IngestionController {
  constructor(private readonly ingestion: IngestionService) {}

  @Get(':jobId')
  @ApiOperation({ summary: 'Get the status of an ingestion submission' })
  @ApiOkResponse({
    description:
      'Queue state; failed or expired submissions may have partially applied batches. Terminal errors use INGESTION_FAILED or INGESTION_EXPIRED.',
    schema: {
      example: {
        job_id: '3da46cb2-879e-4e8d-a22e-5551e987a7ab',
        type: 'enrolment',
        status: 'completed',
        created_at: '2026-11-26T06:27:20.302Z',
        completed_at: '2026-11-26T06:27:21.302Z',
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Invalid job ID' })
  @ApiNotFoundResponse({ description: 'Job not found for this state' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid Bearer token' })
  status(
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.ingestion.getStatus(jobId, request.user?.stateCode ?? '');
  }
}
