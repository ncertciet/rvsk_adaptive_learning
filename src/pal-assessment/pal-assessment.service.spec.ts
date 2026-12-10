import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import {
  AssessmentFact,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
  StudentEnrolment,
} from '../database/entities';
import { CreateAssessmentDto } from './dto/create-assessment.dto';
import { PalAssessmentService } from './pal-assessment.service';

describe('PalAssessmentService', () => {
  const dto: CreateAssessmentDto = {
    pal_program_id: 'PAL2026-001',
    state_code: '07',
    schools: [
      {
        udise_code: '07010100101',
        grades: [
          {
            grade: '2',
            subjects: [
              {
                subject: 'Mathematics',
                gender_assessment: [
                  {
                    gender: 'Male',
                    pre_assessed_student_count: 2,
                    post_assessed_student_count: 3,
                    pre_assessment_score: 40,
                    post_assessment_score: 60,
                    learning_improvement_percentage: 50,
                    time_usage_minutes: 20,
                    pre_assessment_date: '2026-07-10',
                    post_assessment_date: '2026-10-10',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  let service: PalAssessmentService;
  let repositories: Map<unknown, Record<string, unknown>>;
  let transaction: jest.Mock;
  let manager: { getRepository: jest.Mock };
  let factRepository: Record<string, unknown>;
  let enrolmentRepository: Record<string, unknown>;
  let configGet: jest.Mock;

  beforeEach(() => {
    factRepository = {
      find: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({ identifiers: [{}] }),
    };
    enrolmentRepository = {
      findBy: jest.fn().mockResolvedValue([
        {
          udise_code: '07010100101',
          grade: '2',
          subject: 'Mathematics',
          gender: 'Male',
          student_count: 3,
        },
      ]),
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
        {
          findBy: jest.fn().mockResolvedValue([{ subject: 'Mathematics' }]),
        },
      ],
      [StudentEnrolment, enrolmentRepository],
      [AssessmentFact, factRepository],
    ]);
    manager = {
      getRepository: jest.fn((entity: unknown) => repositories.get(entity)),
    };
    transaction = jest.fn(
      (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    );
    configGet = jest.fn((key: string) =>
      key === 'ASSESSMENT_SCORE_MIN' ? '0' : '100',
    );
    service = new PalAssessmentService(
      { transaction } as unknown as DataSource,
      { get: configGet } as unknown as ConfigService,
    );
  });

  it('inserts a validated fact and reports inserted and updated counts', async () => {
    await expect(service.ingest(dto)).resolves.toMatchObject({
      data: {
        pal_program_id: dto.pal_program_id,
        total_schools_received: 1,
        total_assessment_records_inserted: 1,
        total_assessment_records_updated: 0,
      },
    });
    expect(factRepository.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          pal_program_id: dto.pal_program_id,
          pre_assessed_student_count: 2,
          post_assessed_student_count: 3,
          pre_assessment_score: 40,
          post_assessment_score: 60,
        }),
      ],
      ['pal_program_id', 'udise_code', 'grade', 'subject', 'gender'],
    );
  });

  it('reports updates for matching facts and stores empty optionals as null', async () => {
    const body = structuredClone(dto);
    const item = body.schools[0].grades[0].subjects[0].gender_assessment[0];
    item.pre_assessment_score = null;
    item.post_assessment_score = null;
    item.time_usage_minutes = null;
    item.pre_assessment_date = null;
    item.post_assessment_date = null;
    (factRepository.find as jest.Mock).mockResolvedValue([
      {
        udise_code: '07010100101',
        grade: '2',
        subject: 'Mathematics',
        gender: 'Male',
      },
    ]);
    await expect(service.ingest(body)).resolves.toMatchObject({
      data: {
        total_assessment_records_inserted: 0,
        total_assessment_records_updated: 1,
      },
    });
    expect(factRepository.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          pre_assessment_score: null,
          post_assessment_score: null,
          time_usage_minutes: null,
          pre_assessment_date: null,
          post_assessment_date: null,
        }),
      ],
      expect.any(Array),
    );
  });

  it('stores a gender_assessment entry that has only gender', async () => {
    const body = structuredClone(dto);
    body.schools[0].grades[0].subjects[0].gender_assessment = [
      { gender: 'Transgender' },
    ];
    await service.ingest(body);
    expect(factRepository.upsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          gender: 'Transgender',
          pre_assessed_student_count: null,
          post_assessed_student_count: null,
          pre_assessment_score: null,
          post_assessment_score: null,
          learning_improvement_percentage: null,
          time_usage_minutes: null,
          pre_assessment_date: null,
          post_assessment_date: null,
        }),
      ],
      expect.any(Array),
    );
  });
  it('fails before opening a transaction if the score range is missing', async () => {
    configGet.mockReturnValue(undefined);
    await expect(service.ingest(dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a missing programme, state mismatch, uncovered grade, or subject', async () => {
    const program = repositories.get(PalProgram)!;
    (program.findOne as jest.Mock).mockResolvedValue(null);
    await expect(service.ingest(dto)).rejects.toBeInstanceOf(NotFoundException);

    (program.findOne as jest.Mock).mockResolvedValue({
      pal_program_id: dto.pal_program_id,
      state_code: '08',
    });
    await expect(service.ingest(dto)).rejects.toThrow(
      'state_code does not match the PAL programme',
    );
    (program.findOne as jest.Mock).mockResolvedValue({
      pal_program_id: dto.pal_program_id,
      state_code: dto.state_code,
    });

    const invalidGrade = structuredClone(dto);
    invalidGrade.schools[0].grades[0].grade = '9';
    await expect(service.ingest(invalidGrade)).rejects.toThrow(
      'Grade 9 is not covered by the PAL programme',
    );
    const invalidSubject = structuredClone(dto);
    invalidSubject.schools[0].grades[0].subjects[0].subject = 'Science';
    await expect(service.ingest(invalidSubject)).rejects.toThrow(
      'Subject Science is not covered by the PAL programme',
    );
  });

  it('rejects duplicate school, grade, subject, and gender keys', async () => {
    await expect(
      service.ingest({ ...dto, schools: [...dto.schools, dto.schools[0]] }),
    ).rejects.toThrow('schools.udise_code contains duplicate values');

    const duplicateGrade = structuredClone(dto);
    duplicateGrade.schools[0].grades.push(duplicateGrade.schools[0].grades[0]);
    await expect(service.ingest(duplicateGrade)).rejects.toThrow(
      '07010100101.grades contains duplicate values',
    );

    const duplicateSubject = structuredClone(dto);
    duplicateSubject.schools[0].grades[0].subjects.push(
      duplicateSubject.schools[0].grades[0].subjects[0],
    );
    await expect(service.ingest(duplicateSubject)).rejects.toThrow(
      '07010100101.2.subjects contains duplicate values',
    );

    const duplicateGender = structuredClone(dto);
    duplicateGender.schools[0].grades[0].subjects[0].gender_assessment.push(
      duplicateGender.schools[0].grades[0].subjects[0].gender_assessment[0],
    );
    await expect(service.ingest(duplicateGender)).rejects.toThrow(
      '07010100101.2.Mathematics.gender_assessment contains duplicate values',
    );
  });

  it('validates scores and paired assessment dates', async () => {
    const lowScore = structuredClone(dto);
    lowScore.schools[0].grades[0].subjects[0].gender_assessment[0].pre_assessment_score =
      -1;
    await expect(service.ingest(lowScore)).rejects.toThrow(
      'Assessment scores must be between 0 and 100',
    );

    const highScore = structuredClone(dto);
    highScore.schools[0].grades[0].subjects[0].gender_assessment[0].post_assessment_score = 101;
    await expect(service.ingest(highScore)).rejects.toThrow(
      'Assessment scores must be between 0 and 100',
    );

    const invalidDates = structuredClone(dto);
    invalidDates.schools[0].grades[0].subjects[0].gender_assessment[0].pre_assessment_date =
      '2026-10-10';
    invalidDates.schools[0].grades[0].subjects[0].gender_assessment[0].post_assessment_date =
      '2026-07-10';
    await expect(service.ingest(invalidDates)).rejects.toThrow(
      'post_assessment_date must not be earlier than pre_assessment_date',
    );
  });

  it('accepts assessments without looking up student enrolment', async () => {
    (enrolmentRepository.findBy as jest.Mock).mockResolvedValue([]);
    await expect(service.ingest(dto)).resolves.toMatchObject({
      status: 'success',
    });
    expect(enrolmentRepository.findBy).not.toHaveBeenCalled();
    expect(factRepository.upsert).toHaveBeenCalled();
  });

  it('handles a valid zero-record request without issuing an upsert', async () => {
    const empty = structuredClone(dto);
    empty.schools[0].grades[0].subjects[0].gender_assessment = [];
    await expect(service.ingest(empty)).resolves.toMatchObject({
      data: {
        total_assessment_records_inserted: 0,
        total_assessment_records_updated: 0,
      },
    });
    expect(factRepository.upsert).not.toHaveBeenCalled();
  });

  it('chunks large assessment requests into batches of 500', async () => {
    const large = {
      ...dto,
      schools: Array.from({ length: 501 }, (_, index) => {
        const udise = String(index + 1).padStart(11, '0');
        return {
          udise_code: udise,
          grades: [
            {
              grade: '2',
              subjects: [
                {
                  subject: 'Mathematics',
                  gender_assessment: [
                    {
                      ...dto.schools[0].grades[0].subjects[0]
                        .gender_assessment[0],
                    },
                  ],
                },
              ],
            },
          ],
        };
      }),
    };
    const eligible = large.schools.map((school) => ({
      udise_code: school.udise_code,
      grade: '2',
      subject: 'Mathematics',
      gender: 'Male',
      student_count: 3,
    }));
    (enrolmentRepository.findBy as jest.Mock).mockResolvedValue(eligible);
    (factRepository.upsert as jest.Mock)
      .mockResolvedValueOnce({ identifiers: Array(500).fill({}) })
      .mockResolvedValueOnce({ identifiers: [{}] });

    await expect(service.ingest(large)).resolves.toMatchObject({
      data: {
        total_schools_received: 501,
        total_assessment_records_inserted: 501,
      },
    });
    expect(factRepository.upsert).toHaveBeenCalledTimes(2);
  });
});
