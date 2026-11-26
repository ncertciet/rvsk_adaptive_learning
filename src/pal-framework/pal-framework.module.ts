import { Module } from '@nestjs/common';
import { PalFrameworkController } from './pal-framework.controller';
import { PalFrameworkService } from './pal-framework.service';

@Module({
  controllers: [PalFrameworkController],
  providers: [PalFrameworkService],
})
export class PalFrameworkModule {}
