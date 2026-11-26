import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiIngestPalAssessment,
  ApiPalAssessment,
} from '../swagger/pal.swagger';
import { CreateAssessmentDto } from './dto/create-assessment.dto';
import { PalAssessmentService } from './pal-assessment.service';

@ApiPalAssessment()
@Controller('pal/assessment')
export class PalAssessmentController {
  constructor(private readonly service: PalAssessmentService) {}

  @Post()
  @ApiIngestPalAssessment()
  ingest(@Body() dto: CreateAssessmentDto) {
    return this.service.ingest(dto);
  }
}
