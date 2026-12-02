import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { IngestionService } from '../ingestion/ingestion.service';
import {
  ApiIngestPalAssessment,
  ApiPalAssessment,
} from '../swagger/pal.swagger';
import { CreateAssessmentDto } from './dto/create-assessment.dto';
import { PalAssessmentService } from './pal-assessment.service';

@ApiPalAssessment()
@Controller('pal/assessment')
export class PalAssessmentController {
  constructor(
    private readonly service: PalAssessmentService,
    private readonly ingestion: IngestionService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiIngestPalAssessment()
  ingest(@Body() dto: CreateAssessmentDto) {
    return this.ingestion.submit(
      { kind: 'assessment', payload: dto },
      (manager) => this.service.ingest(dto, { manager, validateOnly: true }),
    );
  }
}
