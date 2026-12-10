import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  EnrolmentSubmission,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
  StudentEnrolment,
  TeacherEnrolment,
} from '../database/entities';
import { PalEnrolmentService } from './pal-enrolment.service';
import { CreateEnrolmentDto } from './dto/create-enrolment.dto';

describe('PalEnrolmentService', () => {
  const dto: CreateEnrolmentDto = {
    pal_program_id: 'PAL2026-001',
    state_code: '07',
    submission_reference: 'ENR-001',
    schools: [
      {
        udise_code: '07010100101',
        teacher_enrolment: {
          total_pal_enrolled_teachers: 3,
          teacher_training_enrolled: 2,
          teacher_training_trained: 1,
        },
        student_enrolment: [
          {
            grade: '2',
            subjects: [
              {
                subject: 'Mathematics',
                gender_wise: [
                  { gender: 'Male', student_count: 2 },
                  { gender: 'Female', student_count: 1 },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  let service: PalEnrolmentService;
  let repositories: Map<unknown, Record<string, unknown>>;
  let transaction: jest.Mock;
  let manager: { getRepository: jest.Mock };
  let submissionRepository: Record<string, unknown>;
  let teacherRepository: Record<string, unknown>;
  let studentRepository: Record<string, unknown>;

  beforeEach(() => {
    submissionRepository = {
      findOneBy: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: unknown) => value),
      save: jest.fn().mockResolvedValue({ enrolment_submission_id: 15 }),
    };
    teacherRepository = {
      countBy: jest.fn().mockResolvedValue(0),
      upsert: jest.fn().mockResolvedValue({ identifiers: [{}] }),
    };
    studentRepository = {
      find: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({ identifiers: [{}, {}] }),
    };
    repositories = new Map<unknown, Record<string, unknown>>([
      [
        PalProgram,
        {
          findOne: jest.fn().mockResolvedValue({
            pal_program_id: dto.pal_program_id,
            state_code: dto.state_code,
          }),
        },
      ],
      [
        PalProgramGrade,
        { findBy: jest.fn().mockResolvedValue([{ grade: '2' }]) },
      ],
      [
        PalProgramSubject,
        { findBy: jest.fn().mockResolvedValue([{ subject: 'Mathematics' }]) },
      ],
      [EnrolmentSubmission, submissionRepository],
      [TeacherEnrolment, teacherRepository],
      [StudentEnrolment, studentRepository],
    ]);
    manager = {
      getRepository: jest.fn((entity: unknown) => repositories.get(entity)),
    };
    transaction = jest.fn(
      (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    );
    service = new PalEnrolmentService({
      transaction,
    } as unknown as DataSource);
  });

  it('inserts programme-scoped teacher and student facts and returns counts', async () => {
    await expect(service.ingest(dto)).resolves.toMatchObject({
      data: {
        total_teacher_records_inserted: 1,
        total_teacher_records_updated: 0,
        total_student_records_inserted: 2,
        total_student_records_updated: 0,
      },
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(teacherRepository.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          pal_program_id: dto.pal_program_id,
          enrolment_submission_id: 15,
          udise_code: '07010100101',
        }),
      ],
      ['pal_program_id', 'udise_code'],
    );
    expect(studentRepository.upsert).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          pal_program_id: dto.pal_program_id,
          enrolment_submission_id: 15,
          gender: 'Male',
          student_count: 2,
        }),
      ]),
      ['pal_program_id', 'udise_code', 'grade', 'subject', 'gender'],
    );
  });

  it('reports updates for matching teacher and student keys', async () => {
    (teacherRepository.countBy as jest.Mock).mockResolvedValue(1);
    (studentRepository.find as jest.Mock).mockResolvedValue([
      {
        udise_code: '07010100101',
        grade: '2',
        subject: 'Mathematics',
        gender: 'Male',
      },
    ]);
    await expect(service.ingest(dto)).resolves.toMatchObject({
      data: {
        total_teacher_records_inserted: 0,
        total_teacher_records_updated: 1,
        total_student_records_inserted: 1,
        total_student_records_updated: 1,
      },
    });
  });

  it('returns zero insert counts for empty fact collections', async () => {
    const empty = {
      ...dto,
      schools: [
        {
          ...dto.schools[0],
          student_enrolment: [],
        },
      ],
    };
    (teacherRepository.upsert as jest.Mock).mockResolvedValue({
      identifiers: [],
    });
    await expect(service.ingest(empty)).resolves.toMatchObject({
      data: {
        total_teacher_records_inserted: 0,
        total_student_records_inserted: 0,
      },
    });
    expect(studentRepository.upsert).not.toHaveBeenCalled();
  });

  it('rejects a missing programme and a mismatched state', async () => {
    const program = repositories.get(PalProgram)!;
    (program.findOne as jest.Mock).mockResolvedValue(null);
    await expect(service.ingest(dto)).rejects.toBeInstanceOf(NotFoundException);

    (program.findOne as jest.Mock).mockResolvedValue({
      pal_program_id: dto.pal_program_id,
      state_code: '08',
    });
    await expect(service.ingest(dto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects duplicate schools, grades, subjects, and genders', async () => {
    await expect(
      service.ingest({
        ...dto,
        schools: [...dto.schools, dto.schools[0]],
      }),
    ).rejects.toThrow('schools.udise_code contains duplicate values');

    const duplicateGrade = structuredClone(dto);
    duplicateGrade.schools[0].student_enrolment.push(
      duplicateGrade.schools[0].student_enrolment[0],
    );
    await expect(service.ingest(duplicateGrade)).rejects.toThrow(
      '07010100101.student_enrolment.grade contains duplicate values',
    );

    const duplicateSubject = structuredClone(dto);
    duplicateSubject.schools[0].student_enrolment[0].subjects.push(
      duplicateSubject.schools[0].student_enrolment[0].subjects[0],
    );
    await expect(service.ingest(duplicateSubject)).rejects.toThrow(
      '07010100101.2.subjects contains duplicate values',
    );

    const duplicateGender = structuredClone(dto);
    duplicateGender.schools[0].student_enrolment[0].subjects[0].gender_wise.push(
      { gender: 'Male', student_count: 1 },
    );
    await expect(service.ingest(duplicateGender)).rejects.toThrow(
      '07010100101.2.Mathematics.gender_wise contains duplicate values',
    );
  });

  it('validates teacher counts and programme grade/subject membership', async () => {
    const invalidTrained = structuredClone(dto);
    invalidTrained.schools[0].teacher_enrolment.teacher_training_trained = 3;
    await expect(service.ingest(invalidTrained)).rejects.toThrow(
      'teacher_training_trained must not exceed teacher_training_enrolled',
    );

    const invalidEnrolled = structuredClone(dto);
    invalidEnrolled.schools[0].teacher_enrolment.teacher_training_enrolled = 4;
    await expect(service.ingest(invalidEnrolled)).rejects.toThrow(
      'teacher_training_enrolled must not exceed total_pal_enrolled_teachers',
    );

    const invalidGrade = structuredClone(dto);
    invalidGrade.schools[0].student_enrolment[0].grade = '9';
    await expect(service.ingest(invalidGrade)).rejects.toThrow(
      'Grade 9 is not covered by the PAL programme',
    );

    const invalidSubject = structuredClone(dto);
    invalidSubject.schools[0].student_enrolment[0].subjects[0].subject =
      'Science';
    await expect(service.ingest(invalidSubject)).rejects.toThrow(
      'Subject Science is not covered by the PAL programme',
    );
  });

  it('stores missing teacher training counts as null', async () => {
    const body = structuredClone(dto);
    delete body.schools[0].teacher_enrolment.teacher_training_enrolled;
    delete body.schools[0].teacher_enrolment.teacher_training_trained;
    await service.ingest(body);
    expect(teacherRepository.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          total_pal_enrolled_teachers: 3,
          teacher_training_enrolled: null,
          teacher_training_trained: null,
        }),
      ],
      ['pal_program_id', 'udise_code'],
    );
  });

  it('checks the order of whichever teacher training counts are supplied', async () => {
    const trainedOnly = structuredClone(dto);
    trainedOnly.schools[0].teacher_enrolment.teacher_training_enrolled = null;
    trainedOnly.schools[0].teacher_enrolment.teacher_training_trained = 4;
    await expect(service.ingest(trainedOnly)).rejects.toThrow(
      'teacher_training_trained must not exceed total_pal_enrolled_teachers',
    );
    trainedOnly.schools[0].teacher_enrolment.teacher_training_trained = 3;
    await expect(service.ingest(trainedOnly)).resolves.toBeDefined();

    const enrolledOnly = structuredClone(dto);
    delete enrolledOnly.schools[0].teacher_enrolment.teacher_training_trained;
    enrolledOnly.schools[0].teacher_enrolment.teacher_training_enrolled = 4;
    await expect(service.ingest(enrolledOnly)).rejects.toThrow(
      'teacher_training_enrolled must not exceed total_pal_enrolled_teachers',
    );
  });
  it('rejects submission-reference reuse across programmes', async () => {
    (submissionRepository.findOneBy as jest.Mock).mockResolvedValue({
      pal_program_id: 'PAL-OTHER',
      enrolment_submission_id: 9,
    });
    await expect(service.ingest(dto)).rejects.toBeInstanceOf(ConflictException);
    expect(submissionRepository.save).not.toHaveBeenCalled();
  });

  it.each([
    'uq_pal_enrolment_submission_reference',
    'pal_enrolment_submission_submission_reference_key',
  ])(
    'maps duplicate submission constraint %s to conflict',
    async (constraint) => {
      (submissionRepository.save as jest.Mock).mockRejectedValue({
        code: '23505',
        constraint,
      });
      await expect(service.ingest(dto)).rejects.toMatchObject({
        response: {
          message: 'submission_reference belongs to another PAL programme',
          statusCode: 409,
        },
      });
    },
  );

  it('propagates unrelated database errors', async () => {
    (submissionRepository.save as jest.Mock).mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(service.ingest(dto)).rejects.toThrow('database unavailable');
  });
});
