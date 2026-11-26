import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiPalProgrammes,
  ApiRegisterPalProgramme,
} from '../swagger/pal.swagger';
import { RegisterProgramDto } from './dto/register-program.dto';
import { PalFrameworkService } from './pal-framework.service';

@ApiPalProgrammes()
@Controller('pal/programs')
export class PalFrameworkController {
  constructor(private readonly service: PalFrameworkService) {}

  @Post()
  @ApiRegisterPalProgramme()
  register(@Body() dto: RegisterProgramDto) {
    return this.service.register(dto);
  }
}
