import { Module } from '@nestjs/common';
import { PalAssessmentController } from './pal-assessment.controller';
import { PalAssessmentService } from './pal-assessment.service';

@Module({
  controllers: [PalAssessmentController],
  providers: [PalAssessmentService],
})
export class PalAssessmentModule {}
