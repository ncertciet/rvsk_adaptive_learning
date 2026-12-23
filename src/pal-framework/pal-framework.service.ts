import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import {
  AcademicYear,
  PalPlatformMedium,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
} from '../database/entities';
import { RegisterProgramDto } from './dto/register-program.dto';
import {
  getDatabaseSchema,
  getMasterSchema,
} from '../database/database-schema';

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

function assertUniqueValues(label: string, values: string[]): void {
  if (new Set(values).size !== values.length) {
    throw new BadRequestException(`${label} must not contain duplicates`);
  }
}

@Injectable()
export class PalFrameworkService {
  private readonly masterSchema: string;

  constructor(
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.masterSchema = getMasterSchema(
      config.get<string>('MASTER_SCHEMA') ?? undefined,
    );
  }

  // Returns the requested codes that exist and are active in a shared master table.
  private async findActiveCodes(
    manager: EntityManager,
    table: 'medium_master' | 'subject_master',
    column: 'medium_code' | 'subject_code',
    codes: string[],
  ): Promise<string[]> {
    const rows: Array<{ code: string }> = await manager.query(
      `SELECT ${column} AS code FROM "${this.masterSchema}".${table}
       WHERE ${column} = ANY($1::varchar[]) AND is_active = true`,
      [codes],
    );
    return rows.map((row) => row.code);
  }

  async register(dto: RegisterProgramDto) {
    assertUniqueValues(
      'pal_medium_of_instructions',
      dto.pal_medium_of_instructions,
    );
    assertUniqueValues('grades_covered', dto.grades_covered);
    assertUniqueValues('pal_subjects_covered', dto.pal_subjects_covered);

    try {
      return await this.dataSource.transaction(async (manager) => {
        const academicYear = await manager
          .getRepository(AcademicYear)
          .findOneBy({ academic_year_code: dto.academic_year });
        if (!academicYear) {
          throw new NotFoundException('Academic year does not exist');
        }
        if (!academicYear.is_active) {
          throw new BadRequestException('Academic year is inactive');
        }

        const platformMedium = await manager
          .getRepository(PalPlatformMedium)
          .findOneBy({ platform_medium_code: dto.pal_platform_medium });
        if (!platformMedium) {
          throw new BadRequestException('Invalid platform medium code');
        }
        const [mediums, subjects] = await Promise.all([
          this.findActiveCodes(
            manager,
            'medium_master',
            'medium_code',
            dto.pal_medium_of_instructions,
          ),
          this.findActiveCodes(
            manager,
            'subject_master',
            'subject_code',
            dto.pal_subjects_covered,
          ),
        ]);
        if (mediums.length !== dto.pal_medium_of_instructions.length) {
          throw new BadRequestException('Invalid medium code');
        }
        if (subjects.length !== dto.pal_subjects_covered.length) {
          throw new BadRequestException('Invalid subject code');
        }

        const existing = await manager.getRepository(PalProgram).findOneBy({
          academic_year_id: academicYear.academic_year_id,
          state_code: dto.state_code,
          pal_program_name: dto.pal_program_name,
        });
        if (existing) {
          throw new ConflictException(
            'A programme with this state, academic year, and name already exists',
          );
        }

        const programRepository = manager.getRepository(PalProgram);
        const schema = getDatabaseSchema(programRepository.metadata.schema);
        const sequenceRows: Array<{ value: string }> = await manager.query(
          'SELECT nextval($1::regclass)::text AS value',
          [`"${schema}"."pal_program_id_seq"`],
        );
        const sequenceValue = Number(sequenceRows[0]?.value);
        if (!Number.isSafeInteger(sequenceValue) || sequenceValue < 1) {
          throw new Error('PAL programme identifier sequence is unavailable');
        }
        const programId = `PAL${dto.academic_year.slice(0, 4)}-${String(
          sequenceValue,
        ).padStart(3, '0')}`;

        const program = await programRepository.save(
          programRepository.create({
            pal_program_id: programId,
            academic_year_id: academicYear.academic_year_id,
            state_code: dto.state_code,
            pal_program_name: dto.pal_program_name,
            pal_application_name: dto.pal_application_name,
            pal_platform_medium: platformMedium.platform_medium_name,
            pal_medium_of_instructions: dto.pal_medium_of_instructions,
            integration_mechanism: dto.integration_mechanism,
            technical_architecture: dto.technical_architecture,
            teacher_dashboard_availability: dto.teacher_dashboard_availability,
          }),
        );

        await manager.getRepository(PalProgramGrade).insert(
          dto.grades_covered.map((grade) => ({
            pal_program_id: program.pal_program_id,
            grade,
          })),
        );
        await manager.getRepository(PalProgramSubject).insert(
          dto.pal_subjects_covered.map((subject) => ({
            pal_program_id: program.pal_program_id,
            subject,
          })),
        );

        return {
          status: 'success',
          pal_program_id: program.pal_program_id,
          message: 'PAL programme registered successfully',
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Programme already exists');
      }
      throw error;
    }
  }
}
