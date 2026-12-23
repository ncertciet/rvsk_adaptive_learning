import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import {
  AcademicYear,
  PalProgram,
  PalProgramGrade,
  PalPlatformMedium,
  PalProgramSubject,
} from '../database/entities';
import { PalFrameworkService } from './pal-framework.service';

describe('PalFrameworkService', () => {
  const dto = {
    state_code: '07',
    pal_program_name: 'Learning Programme',
    academic_year: '2026-27',
    pal_application_name: 'Learning App',
    pal_platform_medium: 2,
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
  let sequence: jest.Mock;
  let mediumCodes: string[];
  let subjectCodes: string[];
  let manager: { getRepository: jest.Mock; query: jest.Mock };
  let programRepository: Record<string, unknown>;
  let gradeRepository: Record<string, unknown>;
  let subjectRepository: Record<string, unknown>;
  let platformMediumRepository: Record<string, unknown>;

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
    platformMediumRepository = {
      findOneBy: jest.fn(
        ({ platform_medium_code }: { platform_medium_code: number }) =>
          Promise.resolve(
            ({ 1: 'Mobile', 2: 'Web', 3: 'Both' } as Record<number, string>)[
              platform_medium_code
            ]
              ? {
                  platform_medium_code,
                  platform_medium_name: (
                    { 1: 'Mobile', 2: 'Web', 3: 'Both' } as Record<
                      number,
                      string
                    >
                  )[platform_medium_code],
                }
              : null,
          ),
      ),
    };
    repositories = new Map<unknown, Record<string, unknown>>([
      [AcademicYear, academicYearRepository],
      [PalProgram, programRepository],
      [PalProgramGrade, gradeRepository],
      [PalProgramSubject, subjectRepository],
      [PalPlatformMedium, platformMediumRepository],
    ]);
    mediumCodes = ['Hindi', 'English'];
    subjectCodes = ['Maths', 'English'];
    sequence = jest.fn().mockResolvedValue([{ value: '12' }]);
    query = jest.fn((sql: string, parameters: unknown[]) => {
      if (sql.includes('"rvsk_masters".medium_master')) {
        return Promise.resolve(mediumCodes.map((code) => ({ code })));
      }
      if (sql.includes('"rvsk_masters".subject_master')) {
        return Promise.resolve(subjectCodes.map((code) => ({ code })));
      }
      return sequence(sql, parameters) as Promise<unknown>;
    });
    manager = {
      getRepository: jest.fn((entity: unknown) => repositories.get(entity)),
      query,
    };
    transaction = jest.fn(
      (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    );
    service = new PalFrameworkService(
      { transaction } as unknown as DataSource,
      { get: () => 'rvsk_masters' } as unknown as ConfigService,
    );
  });

  it('creates a programme and its grade and subject records in one transaction', async () => {
    await expect(service.register(dto)).resolves.toMatchObject({
      status: 'success',
      pal_program_id: 'PAL2026-012',
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(sequence).toHaveBeenCalledWith(
      'SELECT nextval($1::regclass)::text AS value',
      ['"rvsk_adaptive_learning"."pal_program_id_seq"'],
    );
    expect(programRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        pal_program_id: 'PAL2026-012',
        pal_platform_medium: 'Web',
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
    expect(sequence).not.toHaveBeenCalled();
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

  it('looks up active medium and subject codes in the shared master schema', async () => {
    await service.register(dto);
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(
        /FROM "rvsk_masters"\.medium_master[\s\S]*is_active = true/,
      ),
      [['Hindi', 'English']],
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringMatching(
        /FROM "rvsk_masters"\.subject_master[\s\S]*is_active = true/,
      ),
      [['Maths', 'English']],
    );
  });

  it.each([
    [1, 'Mobile'],
    [2, 'Web'],
    [3, 'Both'],
  ])('saves platform medium code %i as the name %s', async (code, name) => {
    await service.register({ ...dto, pal_platform_medium: code });
    expect(programRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ pal_platform_medium: name }),
    );
  });

  it('rejects a platform medium code that is not in the master', async () => {
    await expect(
      service.register({ ...dto, pal_platform_medium: 9 }),
    ).rejects.toThrow('Invalid platform medium code');
    expect(programRepository.save).not.toHaveBeenCalled();
  });

  it('rejects unknown or inactive medium and subject codes', async () => {
    mediumCodes = ['Hindi'];
    await expect(service.register(dto)).rejects.toThrow('Invalid medium code');
    mediumCodes = ['Hindi', 'English'];
    subjectCodes = ['Maths'];
    await expect(service.register(dto)).rejects.toThrow('Invalid subject code');
    expect(sequence).not.toHaveBeenCalled();
  });

  it('rejects a matching programme business key', async () => {
    (programRepository.findOneBy as jest.Mock).mockResolvedValue({
      pal_program_id: 'PAL2026-001',
    });
    await expect(service.register(dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(sequence).not.toHaveBeenCalled();
  });

  it.each(['0', '-1', 'invalid', '9007199254740992'])(
    'rejects invalid programme sequence values (%s)',
    async (value) => {
      sequence.mockResolvedValue([{ value }]);
      await expect(service.register(dto)).rejects.toThrow(
        'PAL programme identifier sequence is unavailable',
      );
    },
  );

  it('maps a database unique violation to a conflict', async () => {
    sequence.mockRejectedValue({ code: '23505' });
    await expect(service.register(dto)).rejects.toMatchObject({
      response: { message: 'Programme already exists', statusCode: 409 },
    });
  });

  it('propagates unrelated database errors', async () => {
    sequence.mockRejectedValue(new Error('database unavailable'));
    await expect(service.register(dto)).rejects.toThrow('database unavailable');
  });
});
