import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import {
  AcademicYear,
  PalProgram,
  PalProgramGrade,
  PalProgramSubject,
  PalMedium,
  PalSubject,
} from '../database/entities';
import { PalFrameworkService } from './pal-framework.service';

describe('PalFrameworkService', () => {
  const dto = {
    state_code: '07',
    pal_program_name: 'Learning Programme',
    academic_year: '2026-27',
    pal_application_name: 'Learning App',
    pal_platform_medium: 'Mobile',
    pal_medium_of_instructions: ['Hindi', 'English'],
    integration_mechanism: 'API',
    technical_architecture: 'REST API',
    grades_covered: ['2', '3'],
    pal_subjects_covered: ['Maths', 'English'],
    teacher_dashboard_availability: true,
  };
  let service: PalFrameworkService;
  let repositories: Map<unknown, Record<string, unknown>>;
  let transaction: jest.Mock;
  let query: jest.Mock;
  let manager: { getRepository: jest.Mock; query: jest.Mock };
  let programRepository: Record<string, unknown>;
  let gradeRepository: Record<string, unknown>;
  let subjectRepository: Record<string, unknown>;

  beforeEach(() => {
    const academicYearRepository = {
      findOneBy: jest.fn().mockResolvedValue({
        academic_year_id: 4,
        is_active: true,
      }),
    };
    programRepository = {
      metadata: { schema: 'rvsk_adaptive_learning' },
      findOneBy: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: unknown) => value),
      save: jest.fn((value: unknown) => Promise.resolve(value)),
    };
    gradeRepository = { insert: jest.fn().mockResolvedValue(undefined) };
    subjectRepository = { insert: jest.fn().mockResolvedValue(undefined) };
    repositories = new Map<unknown, Record<string, unknown>>([
      [AcademicYear, academicYearRepository],
      [PalProgram, programRepository],
      [PalProgramGrade, gradeRepository],
      [PalProgramSubject, subjectRepository],
      [
        PalMedium,
        {
          findBy: jest
            .fn()
            .mockResolvedValue([
              { medium_code: 'Hindi' },
              { medium_code: 'English' },
            ]),
        },
      ],
      [
        PalSubject,
        {
          findBy: jest
            .fn()
            .mockResolvedValue([
              { subject_code: 'Maths' },
              { subject_code: 'English' },
            ]),
        },
      ],
    ]);
    query = jest.fn().mockResolvedValue([{ value: '12' }]);
    manager = {
      getRepository: jest.fn((entity: unknown) => repositories.get(entity)),
      query,
    };
    transaction = jest.fn(
      (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    );
    service = new PalFrameworkService({
      transaction,
    } as unknown as DataSource);
  });

  it('creates a programme and its grade and subject records in one transaction', async () => {
    await expect(service.register(dto)).resolves.toMatchObject({
      status: 'success',
      pal_program_id: 'PAL2026-012',
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      'SELECT nextval($1::regclass)::text AS value',
      ['"rvsk_adaptive_learning"."pal_program_id_seq"'],
    );
    expect(programRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        pal_program_id: 'PAL2026-012',
        pal_medium_of_instructions: ['Hindi', 'English'],
      }),
    );
    expect(gradeRepository.insert).toHaveBeenCalledWith([
      { pal_program_id: 'PAL2026-012', grade: '2' },
      { pal_program_id: 'PAL2026-012', grade: '3' },
    ]);
    expect(subjectRepository.insert).toHaveBeenCalledWith([
      { pal_program_id: 'PAL2026-012', subject: 'Maths' },
      { pal_program_id: 'PAL2026-012', subject: 'English' },
    ]);
  });

  it.each([
    [
      'pal_medium_of_instructions',
      { pal_medium_of_instructions: ['Hindi', 'Hindi'] },
    ],
    ['grades_covered', { grades_covered: ['2', '2'] }],
    ['pal_subjects_covered', { pal_subjects_covered: ['Maths', 'Maths'] }],
  ])(
    'rejects duplicate %s before starting a transaction',
    async (_field, change) => {
      await expect(
        service.register({ ...dto, ...change }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects an unknown academic year', async () => {
    const repository = repositories.get(AcademicYear)!;
    (repository.findOneBy as jest.Mock).mockResolvedValue(null);
    await expect(service.register(dto)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects an inactive academic year', async () => {
    const repository = repositories.get(AcademicYear)!;
    (repository.findOneBy as jest.Mock).mockResolvedValue({
      academic_year_id: 4,
      is_active: false,
    });
    await expect(service.register(dto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects unknown medium and subject codes', async () => {
    const medium = repositories.get(PalMedium)!;
    (medium.findBy as jest.Mock).mockResolvedValueOnce([]);
    await expect(service.register(dto)).rejects.toThrow('Invalid medium code');
    const subject = repositories.get(PalSubject)!;
    (subject.findBy as jest.Mock).mockResolvedValueOnce([]);
    await expect(service.register(dto)).rejects.toThrow('Invalid subject code');
  });

  it('rejects a matching programme business key', async () => {
    (programRepository.findOneBy as jest.Mock).mockResolvedValue({
      pal_program_id: 'PAL2026-001',
    });
    await expect(service.register(dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it.each(['0', '-1', 'invalid', '9007199254740992'])(
    'rejects invalid programme sequence values (%s)',
    async (value) => {
      query.mockResolvedValue([{ value }]);
      await expect(service.register(dto)).rejects.toThrow(
        'PAL programme identifier sequence is unavailable',
      );
    },
  );

  it('maps a database unique violation to a conflict', async () => {
    query.mockRejectedValue({ code: '23505' });
    await expect(service.register(dto)).rejects.toMatchObject({
      response: { message: 'Programme already exists', statusCode: 409 },
    });
  });

  it('propagates unrelated database errors', async () => {
    query.mockRejectedValue(new Error('database unavailable'));
    await expect(service.register(dto)).rejects.toThrow('database unavailable');
  });
});
