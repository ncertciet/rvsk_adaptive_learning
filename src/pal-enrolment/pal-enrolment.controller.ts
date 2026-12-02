import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { IngestionService } from '../ingestion/ingestion.service';
import { ApiIngestPalEnrolment, ApiPalEnrolment } from '../swagger/pal.swagger';
import { CreateEnrolmentDto } from './dto/create-enrolment.dto';
import { PalEnrolmentService } from './pal-enrolment.service';

@ApiPalEnrolment()
@Controller('pal/enrolment')
export class PalEnrolmentController {
  constructor(
    private readonly service: PalEnrolmentService,
    private readonly ingestion: IngestionService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiIngestPalEnrolment()
  ingest(@Body() dto: CreateEnrolmentDto) {
    return this.ingestion.submit(
      { kind: 'enrolment', payload: dto },
      (manager) => this.service.ingest(dto, { manager, validateOnly: true }),
    );
  }
}
