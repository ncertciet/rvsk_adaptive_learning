import { Body, Controller, Post } from '@nestjs/common';
import { ApiIngestPalEnrolment, ApiPalEnrolment } from '../swagger/pal.swagger';
import { CreateEnrolmentDto } from './dto/create-enrolment.dto';
import { PalEnrolmentService } from './pal-enrolment.service';

@ApiPalEnrolment()
@Controller('pal/enrolment')
export class PalEnrolmentController {
  constructor(private readonly service: PalEnrolmentService) {}

  @Post()
  @ApiIngestPalEnrolment()
  ingest(@Body() dto: CreateEnrolmentDto) {
    return this.service.ingest(dto);
  }
}
