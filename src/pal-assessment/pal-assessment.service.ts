import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  AssessmentFact,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
  StudentEnrolment,
} from '../database/entities';
import { CreateAssessmentDto } from './dto/create-assessment.dto';

function factKey(
  row: Pick<AssessmentFact, 'udise_code' | 'grade' | 'subject' | 'gender'>,
): string {
  return JSON.stringify([row.udise_code, row.grade, row.subject, row.gender]);
}

function assertUnique(values: string[], field: string): void {
  if (new Set(values).size !== values.length) {
    throw new BadRequestException(`${field} contains duplicate values`);
  }
}

async function validateProgramme(
  manager: EntityManager,
  palProgramId: string,
  stateCode: string,
) {
  const program = await manager.getRepository(PalProgram).findOne({
    where: { pal_program_id: palProgramId },
    lock: { mode: 'pessimistic_write' },
  });
  if (!program) {
    throw new NotFoundException('PAL programme does not exist');
  }
  if (program.state_code !== stateCode) {
    throw new BadRequestException(
      'state_code does not match the PAL programme',
    );
  }
  const [gradeRows, subjectRows] = await Promise.all([
    manager.getRepository(PalProgramGrade).findBy({
      pal_program_id: palProgramId,
    }),
    manager.getRepository(PalProgramSubject).findBy({
      pal_program_id: palProgramId,
    }),
  ]);
  return {
    grades: new Set(gradeRows.map((item) => item.grade)),
    subjects: new Set(subjectRows.map((item) => item.subject)),
  };
}

@Injectable()
export class PalAssessmentService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  async ingest(dto: CreateAssessmentDto) {
    const minScoreRaw = this.config.get<string>('ASSESSMENT_SCORE_MIN');
    const maxScoreRaw = this.config.get<string>('ASSESSMENT_SCORE_MAX');
    if (minScoreRaw === undefined || maxScoreRaw === undefined) {
      throw new ServiceUnavailableException(
        'Assessment score range is not configured',
      );
    }
    const minScore = Number(minScoreRaw);
    const maxScore = Number(maxScoreRaw);

    return this.dataSource.transaction(async (manager) => {
      const { grades, subjects } = await validateProgramme(
        manager,
        dto.pal_program_id,
        dto.state_code,
      );
      assertUnique(
        dto.schools.map((school) => school.udise_code),
        'schools.udise_code',
      );

      const facts: Array<
        Pick<
          AssessmentFact,
          | 'udise_code'
          | 'grade'
          | 'subject'
          | 'gender'
          | 'assessed_student_count'
          | 'pre_assessment_score'
          | 'post_assessment_score'
          | 'learning_improvement_percentage'
          | 'time_usage_minutes'
          | 'pre_assessment_date'
          | 'post_assessment_date'
        >
      > = [];
      const factKeys = new Set<string>();
      for (const school of dto.schools) {
        assertUnique(
          school.grades.map((grade) => grade.grade),
          `${school.udise_code}.grades`,
        );
        for (const grade of school.grades) {
          if (!grades.has(grade.grade)) {
            throw new BadRequestException(
              `Grade ${grade.grade} is not covered by the PAL programme`,
            );
          }
          assertUnique(
            grade.subjects.map((subject) => subject.subject),
            `${school.udise_code}.${grade.grade}.subjects`,
          );
          for (const subject of grade.subjects) {
            if (!subjects.has(subject.subject)) {
              throw new BadRequestException(
                `Subject ${subject.subject} is not covered by the PAL programme`,
              );
            }
            assertUnique(
              subject.gender_assessment.map((item) => item.gender),
              `${school.udise_code}.${grade.grade}.${subject.subject}.gender_assessment`,
            );
            for (const item of subject.gender_assessment) {
              if (
                (item.pre_assessment_score != null &&
                  (item.pre_assessment_score < minScore ||
                    item.pre_assessment_score > maxScore)) ||
                (item.post_assessment_score != null &&
                  (item.post_assessment_score < minScore ||
                    item.post_assessment_score > maxScore))
              ) {
                throw new BadRequestException(
                  `Assessment scores must be between ${minScore} and ${maxScore}`,
                );
              }
              if (
                item.post_assessment_date != null &&
                item.pre_assessment_date != null &&
                item.post_assessment_date < item.pre_assessment_date
              ) {
                throw new BadRequestException(
                  'post_assessment_date must not be earlier than pre_assessment_date',
                );
              }

              const key = factKey({
                udise_code: school.udise_code,
                grade: grade.grade,
                subject: subject.subject,
                gender: item.gender,
              });
              if (factKeys.has(key)) {
                throw new BadRequestException(
                  'Duplicate assessment fact in request',
                );
              }
              factKeys.add(key);
              facts.push({
                udise_code: school.udise_code,
                grade: grade.grade,
                subject: subject.subject,
                gender: item.gender,
                assessed_student_count: item.assessed_student_count,
                pre_assessment_score: item.pre_assessment_score ?? null,
                post_assessment_score: item.post_assessment_score ?? null,
                learning_improvement_percentage:
                  item.learning_improvement_percentage,
                time_usage_minutes: item.time_usage_minutes ?? null,
                pre_assessment_date: item.pre_assessment_date ?? null,
                post_assessment_date: item.post_assessment_date ?? null,
              });
            }
          }
        }
      }

      const eligibility = await this.getCurrentEnrolmentEligibility(
        manager,
        dto.pal_program_id,
      );
      for (const fact of facts) {
        const key = factKey(fact);
        const eligibleCount = eligibility.get(key);
        if (eligibleCount === undefined) {
          throw new BadRequestException(
            `No matching student enrolment found for ${key}`,
          );
        }
        if (fact.assessed_student_count > eligibleCount) {
          throw new BadRequestException(
            `assessed_student_count exceeds eligible enrolment for ${key}`,
          );
        }
      }

      const assessmentFacts = facts.map((fact) => ({
        ...fact,
        pal_program_id: dto.pal_program_id,
      }));
      const factRepository = manager.getRepository(AssessmentFact);
      const existingFacts = await factRepository.find({
        where: {
          pal_program_id: dto.pal_program_id,
          udise_code: In(dto.schools.map((school) => school.udise_code)),
        },
        select: {
          udise_code: true,
          grade: true,
          subject: true,
          gender: true,
        },
      });
      const updated = existingFacts.filter((fact) =>
        factKeys.has(factKey(fact)),
      ).length;
      let assessmentCount = 0;
      for (let offset = 0; offset < assessmentFacts.length; offset += 500) {
        const result = await factRepository.upsert(
          assessmentFacts.slice(offset, offset + 500),
          ['pal_program_id', 'udise_code', 'grade', 'subject', 'gender'],
        );
        assessmentCount += result.identifiers.length;
      }

      return {
        status: 'success',
        message: 'Student assessment data ingested successfully',
        data: {
          pal_program_id: dto.pal_program_id,
          total_schools_received: dto.schools.length,
          total_assessment_records_inserted: assessmentCount - updated,
          total_assessment_records_updated: updated,
        },
      };
    });
  }

  private async getCurrentEnrolmentEligibility(
    manager: EntityManager,
    palProgramId: string,
  ): Promise<Map<string, number>> {
    const rows = await manager.getRepository(StudentEnrolment).findBy({
      pal_program_id: palProgramId,
    });
    if (rows.length === 0) {
      throw new BadRequestException(
        'Assessment requires an existing student enrolment submission',
      );
    }

    return new Map(rows.map((row) => [factKey(row), row.student_count]));
  }
}
