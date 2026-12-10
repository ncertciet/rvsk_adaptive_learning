import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  EnrolmentSubmission,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
  StudentEnrolment,
  TeacherEnrolment,
} from '../database/entities';
import { CreateEnrolmentDto } from './dto/create-enrolment.dto';

function isReferenceConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    (error.constraint === 'pal_enrolment_submission_submission_reference_key' ||
      error.constraint === 'uq_pal_enrolment_submission_reference')
  );
}

function assertUnique(values: string[], field: string): void {
  if (new Set(values).size !== values.length) {
    throw new BadRequestException(`${field} contains duplicate values`);
  }
}

function studentKey(
  row: Pick<StudentEnrolment, 'udise_code' | 'grade' | 'subject' | 'gender'>,
): string {
  return JSON.stringify([row.udise_code, row.grade, row.subject, row.gender]);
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
  const grades = await manager.getRepository(PalProgramGrade).findBy({
    pal_program_id: palProgramId,
  });
  const subjects = await manager.getRepository(PalProgramSubject).findBy({
    pal_program_id: palProgramId,
  });

  return {
    grades: new Set(grades.map((item) => item.grade)),
    subjects: new Set(subjects.map((item) => item.subject)),
  };
}

@Injectable()
export class PalEnrolmentService {
  constructor(private readonly dataSource: DataSource) {}

  async ingest(
    dto: CreateEnrolmentDto,
    options?: {
      manager?: EntityManager;
      validateOnly?: boolean;
      totalSchoolsReceived?: number;
    },
  ) {
    try {
      const execute = async (manager: EntityManager) => {
        const { grades, subjects } = await validateProgramme(
          manager,
          dto.pal_program_id,
          dto.state_code,
        );

        assertUnique(
          dto.schools.map((school) => school.udise_code),
          'schools.udise_code',
        );

        const teacherRows: Array<
          Pick<
            TeacherEnrolment,
            | 'udise_code'
            | 'total_pal_enrolled_teachers'
            | 'teacher_training_enrolled'
            | 'teacher_training_trained'
          >
        > = [];
        const studentRows: Array<
          Pick<
            StudentEnrolment,
            'udise_code' | 'grade' | 'subject' | 'gender' | 'student_count'
          >
        > = [];
        const factKeys = new Set<string>();

        for (const school of dto.schools) {
          const teacher = school.teacher_enrolment;
          const enrolled = teacher.teacher_training_enrolled ?? null;
          const trained = teacher.teacher_training_trained ?? null;
          // The training counts are optional; check the order of those supplied.
          if (enrolled !== null && trained !== null && trained > enrolled) {
            throw new BadRequestException(
              'teacher_training_trained must not exceed teacher_training_enrolled',
            );
          }
          if (
            enrolled !== null &&
            enrolled > teacher.total_pal_enrolled_teachers
          ) {
            throw new BadRequestException(
              'teacher_training_enrolled must not exceed total_pal_enrolled_teachers',
            );
          }
          if (
            enrolled === null &&
            trained !== null &&
            trained > teacher.total_pal_enrolled_teachers
          ) {
            throw new BadRequestException(
              'teacher_training_trained must not exceed total_pal_enrolled_teachers',
            );
          }

          teacherRows.push({
            udise_code: school.udise_code,
            total_pal_enrolled_teachers: teacher.total_pal_enrolled_teachers,
            teacher_training_enrolled: enrolled,
            teacher_training_trained: trained,
          });

          assertUnique(
            school.student_enrolment.map((grade) => grade.grade),
            `${school.udise_code}.student_enrolment.grade`,
          );
          for (const grade of school.student_enrolment) {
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
                subject.gender_wise.map((item) => item.gender),
                `${school.udise_code}.${grade.grade}.${subject.subject}.gender_wise`,
              );
              for (const gender of subject.gender_wise) {
                const key = studentKey({
                  udise_code: school.udise_code,
                  grade: grade.grade,
                  subject: subject.subject,
                  gender: gender.gender,
                });
                if (factKeys.has(key)) {
                  throw new BadRequestException(
                    'Duplicate student enrolment fact in request',
                  );
                }
                factKeys.add(key);
                studentRows.push({
                  udise_code: school.udise_code,
                  grade: grade.grade,
                  subject: subject.subject,
                  gender: gender.gender,
                  student_count: gender.student_count,
                });
              }
            }
          }
        }

        const submissions = manager.getRepository(EnrolmentSubmission);
        const existingSubmission = await submissions.findOneBy({
          submission_reference: dto.submission_reference,
        });
        if (
          existingSubmission &&
          existingSubmission.pal_program_id !== dto.pal_program_id
        ) {
          throw new ConflictException(
            'submission_reference belongs to another PAL programme',
          );
        }

        if (options?.validateOnly) {
          return;
        }

        const submission = await submissions.save(
          submissions.create({
            ...(existingSubmission
              ? {
                  enrolment_submission_id:
                    existingSubmission.enrolment_submission_id,
                }
              : {}),
            pal_program_id: dto.pal_program_id,
            state_code: dto.state_code,
            submission_reference: dto.submission_reference,
            total_schools_received:
              options?.totalSchoolsReceived ?? dto.schools.length,
            submission_date: new Date(),
            submission_status: 'accepted',
          }),
        );

        const teachers = teacherRows.map((row) => ({
          ...row,
          pal_program_id: dto.pal_program_id,
          enrolment_submission_id: submission.enrolment_submission_id,
        }));
        const studentFacts = studentRows.map((row) => ({
          ...row,
          pal_program_id: dto.pal_program_id,
          enrolment_submission_id: submission.enrolment_submission_id,
        }));
        const teacherRepository = manager.getRepository(TeacherEnrolment);
        const studentRepository = manager.getRepository(StudentEnrolment);
        const scope = {
          pal_program_id: dto.pal_program_id,
          udise_code: In(dto.schools.map((school) => school.udise_code)),
        };
        const teacherUpdated = await teacherRepository.countBy(scope);
        const existingStudents = await studentRepository.find({
          where: scope,
          select: {
            udise_code: true,
            grade: true,
            subject: true,
            gender: true,
          },
        });
        const studentUpdated = existingStudents.filter((row) =>
          factKeys.has(studentKey(row)),
        ).length;
        let teacherCount = 0;
        let studentCount = 0;
        for (let offset = 0; offset < teachers.length; offset += 500) {
          const result = await teacherRepository.upsert(
            teachers.slice(offset, offset + 500),
            ['pal_program_id', 'udise_code'],
          );
          teacherCount += result.identifiers.length;
        }
        for (let offset = 0; offset < studentFacts.length; offset += 500) {
          const result = await studentRepository.upsert(
            studentFacts.slice(offset, offset + 500),
            ['pal_program_id', 'udise_code', 'grade', 'subject', 'gender'],
          );
          studentCount += result.identifiers.length;
        }

        return {
          status: 'success',
          message: 'Student and teacher enrolment data ingested successfully',
          data: {
            pal_program_id: dto.pal_program_id,
            submission_reference: dto.submission_reference,
            total_schools_received: dto.schools.length,
            total_teacher_records_inserted: teacherCount - teacherUpdated,
            total_teacher_records_updated: teacherUpdated,
            total_student_records_inserted: studentCount - studentUpdated,
            total_student_records_updated: studentUpdated,
          },
        };
      };
      return options?.manager
        ? await execute(options.manager)
        : await this.dataSource.transaction(execute);
    } catch (error) {
      if (isReferenceConflict(error)) {
        throw new ConflictException(
          'submission_reference belongs to another PAL programme',
        );
      }
      throw error;
    }
  }
}
