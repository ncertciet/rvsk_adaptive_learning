import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsDefined,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

export class GenderAssessmentDto {
  @ApiProperty({ enum: ['Male', 'Female', 'Transgender'], example: 'Male' })
  @Transform(trim)
  @IsString()
  @Matches(/^(Male|Female|Transgender)$/, {
    message: 'gender must be one of Male, Female or Transgender',
  })
  gender: string;

  @ApiPropertyOptional({
    type: Number,
    example: 30,
    minimum: 0,
    nullable: true,
    description: 'Number of students who took the pre-assessment',
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  pre_assessed_student_count?: number | null;
  @ApiPropertyOptional({
    type: Number,
    example: 28,
    minimum: 0,
    nullable: true,
    description: 'Number of students who took the post-assessment',
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  post_assessed_student_count?: number | null;

  @ApiPropertyOptional({ type: Number, example: 42.5, nullable: true })
  @Transform(emptyToNull)
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  pre_assessment_score?: number | null;

  @ApiPropertyOptional({ type: Number, example: 68.75, nullable: true })
  @Transform(emptyToNull)
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  post_assessment_score?: number | null;

  @ApiPropertyOptional({ type: Number, example: 61.76, nullable: true })
  @Transform(emptyToNull)
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  learning_improvement_percentage?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 120,
    minimum: 0,
    nullable: true,
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  time_usage_minutes?: number | null;

  @ApiPropertyOptional({
    type: String,
    example: '2026-07-10',
    format: 'date',
    nullable: true,
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  pre_assessment_date?: string | null;

  @ApiPropertyOptional({
    type: String,
    example: '2026-10-10',
    format: 'date',
    nullable: true,
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  post_assessment_date?: string | null;
}

export class AssessmentSubjectDto {
  @ApiProperty({ example: 'MATH', description: 'Subject master code' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  subject: string;

  @ApiProperty({ type: [GenderAssessmentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => GenderAssessmentDto)
  gender_assessment: GenderAssessmentDto[];
}

export class AssessmentGradeDto {
  @ApiProperty({ example: '2' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  grade: string;

  @ApiProperty({ type: [AssessmentSubjectDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AssessmentSubjectDto)
  subjects: AssessmentSubjectDto[];
}

export class AssessmentSchoolDto {
  @ApiProperty({ example: '07010100101' })
  @Transform(trim)
  @IsString()
  @Matches(/^\d{11}$/)
  udise_code: string;

  @ApiProperty({ type: [AssessmentGradeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AssessmentGradeDto)
  grades: AssessmentGradeDto[];
}

export class CreateAssessmentDto {
  @ApiProperty({ example: 'PAL2026-001' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  pal_program_id: string;

  @ApiProperty({ example: '07' })
  @Transform(trim)
  @IsString()
  @Matches(/^\d{2}$/)
  state_code: string;

  @ApiProperty({ type: [AssessmentSchoolDto] })
  @IsArray()
  @IsDefined()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AssessmentSchoolDto)
  schools: AssessmentSchoolDto[];
}
