import { Module } from '@nestjs/common';
import { PalEnrolmentController } from './pal-enrolment.controller';
import { PalEnrolmentService } from './pal-enrolment.service';

@Module({
  controllers: [PalEnrolmentController],
  providers: [PalEnrolmentService],
})
export class PalEnrolmentModule {}
