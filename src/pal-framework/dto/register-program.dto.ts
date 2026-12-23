import { Transform, TransformFnParams } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  Matches,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;

// Platform medium codes accepted by the API: 1 = Mobile, 2 = Web, 3 = Both.
export const PLATFORM_MEDIUM_CODES = [1, 2, 3];

// Accepts the digit as a number or as a numeric string such as "2".
const toPlatformMediumCode = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' && /^\s*[123]\s*$/.test(value)
    ? Number(value.trim())
    : value;

const trimArray = ({ value }: TransformFnParams): unknown => {
  if (!Array.isArray(value)) {
    return value;
  }
  return (value as unknown[]).map((item: unknown) =>
    typeof item === 'string' ? item.trim() : item,
  );
};

export class RegisterProgramDto {
  @ApiProperty({ example: '07' })
  @Transform(trim)
  @IsString()
  @Matches(/^\d{2}$/)
  state_code: string;

  @ApiProperty({ example: 'Foundational Learning Programme' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  pal_program_name: string;

  @ApiProperty({ example: '2026-27' })
  @Transform(trim)
  @IsString()
  @Matches(/^\d{4}-\d{2}$/)
  academic_year: string;

  @ApiProperty({ example: 'Learning App' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  pal_application_name: string;

  @ApiProperty({
    enum: PLATFORM_MEDIUM_CODES,
    example: 1,
    description: 'Platform medium code: 1 = Mobile, 2 = Web, 3 = Both',
  })
  @Transform(toPlatformMediumCode)
  @IsIn(PLATFORM_MEDIUM_CODES, {
    message: 'pal_platform_medium must be 1 (Mobile), 2 (Web) or 3 (Both)',
  })
  pal_platform_medium: number;

  @ApiProperty({
    type: [String],
    example: ['HI', 'EN'],
    description: 'Medium master codes',
  })
  @IsArray()
  @ArrayMinSize(1)
  @Transform(trimArray)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  pal_medium_of_instructions: string[];

  @ApiProperty({ example: 'API' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  integration_mechanism: string;

  @ApiProperty({
    example: 'Cloud-based application with REST API integration',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  technical_architecture: string;

  @ApiProperty({ type: [String], example: ['2', '3'] })
  @IsArray()
  @ArrayMinSize(1)
  @Transform(trimArray)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(20, { each: true })
  grades_covered: string[];

  @ApiProperty({
    type: [String],
    example: ['MATH', 'ENG'],
    description: 'Subject master codes',
  })
  @IsArray()
  @ArrayMinSize(1)
  @Transform(trimArray)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  pal_subjects_covered: string[];

  @ApiProperty({ example: true })
  @IsDefined()
  @IsBoolean()
  teacher_dashboard_availability: boolean;
}
