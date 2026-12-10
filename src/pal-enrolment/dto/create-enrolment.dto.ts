import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsInt,
  IsNotEmpty,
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

export class GenderCountDto {
  @ApiProperty({ enum: ['Male', 'Female', 'Transgender'], example: 'Male' })
  @Transform(trim)
  @IsString()
  @Matches(/^(Male|Female|Transgender)$/, {
    message: 'gender must be one of Male, Female or Transgender',
  })
  gender: string;

  @ApiProperty({ example: 30, minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  student_count: number;
}

export class EnrolmentSubjectDto {
  @ApiProperty({ example: 'MATH', description: 'Subject master code' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  subject: string;

  @ApiProperty({ type: [GenderCountDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => GenderCountDto)
  gender_wise: GenderCountDto[];
}

export class StudentGradeDto {
  @ApiProperty({ example: '2' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  grade: string;

  @ApiProperty({ type: [EnrolmentSubjectDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => EnrolmentSubjectDto)
  subjects: EnrolmentSubjectDto[];
}

export class TeacherEnrolmentDto {
  @ApiProperty({ example: 25, minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  total_pal_enrolled_teachers: number;

  @ApiPropertyOptional({
    type: Number,
    example: 20,
    minimum: 0,
    nullable: true,
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  teacher_training_enrolled?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 18,
    minimum: 0,
    nullable: true,
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  teacher_training_trained?: number | null;
}

export class EnrolmentSchoolDto {
  @ApiProperty({ example: '07010100101' })
  @Transform(trim)
  @IsString()
  @Matches(/^\d{11}$/)
  udise_code: string;

  @ApiProperty({ type: TeacherEnrolmentDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => TeacherEnrolmentDto)
  teacher_enrolment: TeacherEnrolmentDto;

  @ApiProperty({ type: [StudentGradeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StudentGradeDto)
  student_enrolment: StudentGradeDto[];
}

export class CreateEnrolmentDto {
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

  @ApiProperty({ example: 'ENR-2026-0001' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  submission_reference: string;

  @ApiProperty({ type: [EnrolmentSchoolDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => EnrolmentSchoolDto)
  schools: EnrolmentSchoolDto[];
}
