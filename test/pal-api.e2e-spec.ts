import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { configureHttpApp } from '../src/configure-http-app';
import {
  DEFAULT_DATABASE_SCHEMA,
  getDatabaseSchema,
} from '../src/database/database-schema';
import {
  AcademicYear,
  AssessmentFact,
  EnrolmentSubmission,
  PalProgram,
  StudentEnrolment,
  TeacherEnrolment,
} from '../src/database/entities';
import { PalEnrolmentService } from '../src/pal-enrolment/pal-enrolment.service';
import { PalAssessmentService } from '../src/pal-assessment/pal-assessment.service';
import { CreatePalSchema1796500000000 } from '../src/database/migrations/1796500000000-CreatePalSchema';

const testDatabase = process.env.TEST_DB_DATABASE;
const runDatabaseTests = Boolean(testDatabase?.endsWith('_test'));
const describeWithDatabase = runDatabaseTests ? describe : describe.skip;

describeWithDatabase('PAL API (isolated PostgreSQL integration)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let programId: string;
  let academicYearCode: string;
  let enrolmentReference: string;
  const extraProgramIds: string[] = [];
  const enrolmentRequest = () => ({
    pal_program_id: programId,
    state_code: '99',
    submission_reference: enrolmentReference,
    schools: [
      {
        udise_code: '99010100101',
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
                  { gender: 'Other', student_count: 0 },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  beforeAll(async () => {
    if (!testDatabase?.endsWith('_test')) {
      throw new Error(
        'Set TEST_DB_DATABASE to a dedicated database ending in _test',
      );
    }
    if (
      !process.env.TEST_DB_USERNAME ||
      process.env.TEST_DB_PASSWORD === undefined
    ) {
      throw new Error(
        'Set TEST_DB_USERNAME and TEST_DB_PASSWORD for the isolated test database',
      );
    }
    process.env.NODE_ENV = 'test';
    process.env.DB_HOST = process.env.TEST_DB_HOST ?? 'localhost';
    process.env.DB_PORT = process.env.TEST_DB_PORT ?? '5432';
    process.env.DB_DATABASE = testDatabase;
    process.env.DB_USERNAME = process.env.TEST_DB_USERNAME;
    process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD;
    process.env.DB_SCHEMA =
      process.env.TEST_DB_SCHEMA ?? DEFAULT_DATABASE_SCHEMA;
    process.env.DB_SYNCHRONIZE = 'false';
    process.env.DB_LOGGING = 'false';
    process.env.AUTH_ENABLED = 'false';
    delete process.env.AUTH_BASE_URL;
    process.env.ASSESSMENT_SCORE_MIN =
      process.env.TEST_ASSESSMENT_SCORE_MIN ?? '0';
    process.env.ASSESSMENT_SCORE_MAX =
      process.env.TEST_ASSESSMENT_SCORE_MAX ?? '100';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureHttpApp(app);
    await app.init();
    dataSource = app.get(DataSource);
    await dataSource.query(
      `CREATE SCHEMA IF NOT EXISTS "${getDatabaseSchema(process.env.DB_SCHEMA)}"`,
    );
    await dataSource.runMigrations();

    const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
    const yearSuffix = String(Math.floor(Math.random() * 100)).padStart(2, '0');
    academicYearCode = `2099-${yearSuffix}`;
    enrolmentReference = `ENR-E2E-${suffix}`;
    const programName = `E2E programme ${suffix}`;

    await dataSource.getRepository(AcademicYear).insert({
      academic_year_code: academicYearCode,
      academic_year_name: academicYearCode,
      is_active: true,
    });

    const registration = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/programs')
      .send({
        state_code: '99',
        pal_program_name: programName,
        academic_year: academicYearCode,
        pal_application_name: 'E2E App',
        pal_platform_medium: 'Mobile',
        pal_medium_of_instructions: ['English', 'Hindi'],
        integration_mechanism: 'API',
        technical_architecture: 'Test',
        grades_covered: ['2', '3'],
        pal_subjects_covered: ['Mathematics', 'English'],
        teacher_dashboard_availability: true,
      })
      .expect(201);
    const registrationBody = registration.body as {
      pal_program_id: string;
    };
    programId = registrationBody.pal_program_id;
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized && programId) {
      for (const id of [programId, ...extraProgramIds]) {
        await dataSource
          .getRepository(AssessmentFact)
          .delete({ pal_program_id: id });
        await dataSource
          .getRepository(EnrolmentSubmission)
          .delete({ pal_program_id: id });
        await dataSource
          .getRepository(PalProgram)
          .delete({ pal_program_id: id });
      }
      await dataSource
        .getRepository(AcademicYear)
        .delete({ academic_year_code: academicYearCode });
    }
    await app?.close();
  }, 30_000);

  it('reports a reachable PostgreSQL database through the health endpoint', async () => {
    const response = await request(app.getHttpServer() as App)
      .get('/api/v1/health')
      .expect(200);
    const { timestamp } = response.body as { timestamp: string };
    expect(timestamp).toEqual(expect.any(String));
    expect(response.body).toEqual({
      status: 'up',
      components: [
        { name: 'application', status: 'up' },
        { name: 'database', status: 'up' },
      ],
      timestamp,
    });
  });

  it('stores programme registration mediums as an array on the programme', async () => {
    const program = await dataSource.getRepository(PalProgram).findOneByOrFail({
      pal_program_id: programId,
    });
    expect(program.pal_medium_of_instructions).toEqual(['English', 'Hindi']);
  });

  it('inserts enrolment once and updates matching rows when the reference is reused', async () => {
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(enrolmentRequest())
      .expect(201);

    const responseBody = response.body as {
      data: Record<string, unknown>;
    };
    expect(responseBody.data).toMatchObject({
      pal_program_id: programId,
      submission_reference: enrolmentReference,
      total_schools_received: 1,
      total_teacher_records_inserted: 1,
      total_teacher_records_updated: 0,
      total_student_records_inserted: 3,
      total_student_records_updated: 0,
    });
    const repeated = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(enrolmentRequest())
      .expect(201);
    expect(
      (repeated.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_teacher_records_inserted: 0,
      total_teacher_records_updated: 1,
      total_student_records_inserted: 0,
      total_student_records_updated: 3,
    });
    expect(
      await dataSource
        .getRepository(TeacherEnrolment)
        .countBy({ pal_program_id: programId }),
    ).toBe(1);
    expect(
      await dataSource
        .getRepository(StudentEnrolment)
        .countBy({ pal_program_id: programId }),
    ).toBe(3);
    expect(
      await dataSource.getRepository(EnrolmentSubmission).countBy({
        submission_reference: enrolmentReference,
      }),
    ).toBe(1);
  });

  it('replaces counts on matching subjects, inserts new subjects, and retains omitted genders', async () => {
    const teachers = dataSource.getRepository(TeacherEnrolment);
    const students = dataSource.getRepository(StudentEnrolment);
    const beforeTeacher = await teachers.findOneByOrFail({
      pal_program_id: programId,
    });
    const beforeStudent = await students.findOneByOrFail({
      pal_program_id: programId,
      subject: 'Mathematics',
      gender: 'Male',
    });
    const body = enrolmentRequest();
    body.schools[0].teacher_enrolment = {
      total_pal_enrolled_teachers: 5,
      teacher_training_enrolled: 4,
      teacher_training_trained: 3,
    };
    body.schools[0].student_enrolment[0].subjects = [
      {
        subject: 'Mathematics',
        gender_wise: [{ gender: 'Male', student_count: 4 }],
      },
      {
        subject: 'English',
        gender_wise: [{ gender: 'Male', student_count: 6 }],
      },
    ];
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(body)
      .expect(201);
    expect(
      (response.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_teacher_records_inserted: 0,
      total_teacher_records_updated: 1,
      total_student_records_inserted: 1,
      total_student_records_updated: 1,
    });
    const afterTeacher = await teachers.findOneByOrFail({
      pal_program_id: programId,
    });
    expect(afterTeacher).toMatchObject({
      teacher_enrolment_id: beforeTeacher.teacher_enrolment_id,
      created_at: beforeTeacher.created_at,
      total_pal_enrolled_teachers: 5,
    });
    const afterStudent = await students.findOneByOrFail({
      pal_program_id: programId,
      subject: 'Mathematics',
      gender: 'Male',
    });
    expect(afterStudent).toMatchObject({
      student_enrolment_id: beforeStudent.student_enrolment_id,
      created_at: beforeStudent.created_at,
      student_count: 4,
    });
    expect(await students.countBy({ pal_program_id: programId })).toBe(4);
    expect(
      await students.findOneByOrFail({
        pal_program_id: programId,
        subject: 'Mathematics',
        gender: 'Female',
      }),
    ).toMatchObject({ student_count: 1 });
  });

  it('merges a new reference without hiding earlier subjects or genders', async () => {
    const body = enrolmentRequest();
    body.submission_reference += '-PARTIAL';
    body.schools[0].student_enrolment[0].subjects = [
      {
        subject: 'English',
        gender_wise: [
          { gender: 'Male', student_count: 5 },
          { gender: 'Female', student_count: 2 },
        ],
      },
    ];
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(body)
      .expect(201);
    expect(
      (response.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_teacher_records_inserted: 0,
      total_teacher_records_updated: 1,
      total_student_records_inserted: 1,
      total_student_records_updated: 1,
    });
    expect(
      await dataSource
        .getRepository(StudentEnrolment)
        .countBy({ pal_program_id: programId }),
    ).toBe(5);
  });

  it('inserts different grades and schools without overwriting existing matching subjects', async () => {
    const body = enrolmentRequest();
    body.submission_reference += '-KEYS';
    body.schools[0].student_enrolment[0].grade = '3';
    body.schools[0].student_enrolment[0].subjects[0].gender_wise = [
      { gender: 'Male', student_count: 8 },
    ];
    const newSchool = structuredClone(body.schools[0]);
    newSchool.udise_code = '99010100102';
    newSchool.student_enrolment[0].grade = '2';
    body.schools.push(newSchool);
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(body)
      .expect(201);
    expect(
      (response.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_teacher_records_inserted: 1,
      total_teacher_records_updated: 1,
      total_student_records_inserted: 2,
      total_student_records_updated: 0,
    });
    expect(
      await dataSource.getRepository(StudentEnrolment).findOneByOrFail({
        pal_program_id: programId,
        udise_code: '99010100101',
        grade: '2',
        subject: 'Mathematics',
        gender: 'Male',
      }),
    ).toMatchObject({ student_count: 4 });
  });

  it('keeps programmes separate and rejects reference reuse across programmes', async () => {
    const registration = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/programs')
      .send({
        state_code: '99',
        pal_program_name: `Other programme ${randomUUID()}`,
        academic_year: academicYearCode,
        pal_application_name: 'E2E App',
        pal_platform_medium: 'Mobile',
        pal_medium_of_instructions: ['English'],
        integration_mechanism: 'API',
        technical_architecture: 'Test',
        grades_covered: ['2'],
        pal_subjects_covered: ['Mathematics'],
        teacher_dashboard_availability: true,
      })
      .expect(201);
    const otherId = (registration.body as { pal_program_id: string })
      .pal_program_id;
    extraProgramIds.push(otherId);
    const body = enrolmentRequest();
    body.pal_program_id = otherId;
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(body)
      .expect(409);
    expect(
      await dataSource
        .getRepository(TeacherEnrolment)
        .countBy({ pal_program_id: otherId }),
    ).toBe(0);
    body.submission_reference += '-OTHER';
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(body)
      .expect(201);
    expect(
      await dataSource.getRepository(StudentEnrolment).findOneByOrFail({
        pal_program_id: otherId,
        gender: 'Male',
      }),
    ).toMatchObject({ student_count: 2 });
    expect(
      await dataSource.getRepository(StudentEnrolment).findOneByOrFail({
        pal_program_id: programId,
        udise_code: '99010100101',
        grade: '2',
        subject: 'Mathematics',
        gender: 'Male',
      }),
    ).toMatchObject({ student_count: 4 });
  });

  it('serializes concurrent upserts for the same programme and reference', async () => {
    const body = enrolmentRequest();
    body.submission_reference += '-CONCURRENT';
    body.schools[0].student_enrolment[0] = {
      grade: '3',
      subjects: [
        {
          subject: 'English',
          gender_wise: [{ gender: 'Male', student_count: 7 }],
        },
      ],
    };
    const otherBody = structuredClone(body);
    otherBody.schools[0].student_enrolment[0].subjects[0].gender_wise[0].student_count = 9;
    const responses = await Promise.all(
      [body, otherBody].map((payload) =>
        request(app.getHttpServer() as App)
          .post('/api/v1/pal/enrolment')
          .send(payload)
          .expect(201),
      ),
    );
    const results = responses.map(
      (response) =>
        (
          response.body as {
            data: {
              total_student_records_inserted: number;
              total_student_records_updated: number;
            };
          }
        ).data,
    );
    expect(
      results.map((result) => result.total_student_records_inserted).sort(),
    ).toEqual([0, 1]);
    expect(
      results.map((result) => result.total_student_records_updated).sort(),
    ).toEqual([0, 1]);
    expect(
      await dataSource
        .getRepository(EnrolmentSubmission)
        .countBy({ submission_reference: body.submission_reference }),
    ).toBe(1);
    const rows = await dataSource.getRepository(StudentEnrolment).findBy({
      pal_program_id: programId,
      grade: '3',
      subject: 'English',
      gender: 'Male',
    });
    expect(rows).toHaveLength(1);
    expect([7, 9]).toContain(rows[0].student_count);
  });

  it('rolls back earlier teacher updates and submission metadata when a later database write fails', async () => {
    const teacherRepository = dataSource.getRepository(TeacherEnrolment);
    const before = await teacherRepository.findOneByOrFail({
      pal_program_id: programId,
      udise_code: '99010100101',
    });
    const body = enrolmentRequest();
    body.submission_reference += '-ROLLBACK';
    body.schools[0].teacher_enrolment.total_pal_enrolled_teachers = 99;
    body.schools[0].student_enrolment[0].subjects[0].gender_wise[0].student_count =
      -1;
    // Bypass DTO validation to exercise a database failure after the teacher upsert.
    await expect(
      app.get(PalEnrolmentService).ingest(body),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await teacherRepository.findOneByOrFail({
        pal_program_id: programId,
        udise_code: '99010100101',
      }),
    ).toEqual(before);
    expect(
      await dataSource.getRepository(EnrolmentSubmission).countBy({
        submission_reference: body.submission_reference,
      }),
    ).toBe(0);
    expect(
      await dataSource.getRepository(StudentEnrolment).findOneByOrFail({
        pal_program_id: programId,
        udise_code: '99010100101',
        grade: '2',
        subject: 'Mathematics',
        gender: 'Male',
      }),
    ).toMatchObject({ student_count: 4 });
  });

  it('ingests a matching assessment and rolls back an invalid request', async () => {
    const body = {
      pal_program_id: programId,
      state_code: '99',
      schools: [
        {
          udise_code: '99010100101',
          grades: [
            {
              grade: '2',
              subjects: [
                {
                  subject: 'Mathematics',
                  gender_assessment: [
                    {
                      gender: 'Male',
                      assessed_student_count: 2,
                      pre_assessment_score: 40,
                      post_assessment_score: 60,
                      learning_improvement_percentage: 50,
                      time_usage_minutes: 20,
                      pre_assessment_date: '2026-07-10',
                      post_assessment_date: '2026-10-10',
                    },
                  ],
                },
                {
                  subject: 'English',
                  gender_assessment: [
                    {
                      gender: 'Male',
                      assessed_student_count: 5,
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
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(body)
      .expect(201);
    const responseBody = response.body as {
      data: { total_assessment_records_inserted: number };
    };
    expect(responseBody.data.total_assessment_records_inserted).toBe(2);
    expect(responseBody.data).not.toHaveProperty('submission_reference');
    const repository = dataSource.getRepository(AssessmentFact);
    const savedFacts = await repository.findBy({ pal_program_id: programId });

    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send({ ...body, submission_reference: 'ASM-OBSOLETE' })
      .expect(400);
    expect(await repository.findBy({ pal_program_id: programId })).toEqual(
      savedFacts,
    );

    const overCount = structuredClone(body);
    overCount.schools[0].grades[0].subjects[1].gender_assessment[0].assessed_student_count = 6;
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(overCount)
      .expect(400);
    expect(await repository.findBy({ pal_program_id: programId })).toEqual(
      savedFacts,
    );

    const invalid = {
      ...body,
      schools: [
        body.schools[0],
        {
          ...body.schools[0],
          udise_code: '99010100102',
          grades: [
            {
              ...body.schools[0].grades[0],
              grade: '3',
            },
          ],
        },
      ],
    };
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(invalid)
      .expect(400);
    expect(await repository.findBy({ pal_program_id: programId })).toEqual(
      savedFacts,
    );

    const before = await repository.findOneByOrFail({
      pal_program_id: programId,
      subject: 'Mathematics',
      gender: 'Male',
    });
    const update = structuredClone(body);
    update.schools[0].grades[0].subjects = [
      update.schools[0].grades[0].subjects[0],
    ];
    update.schools[0].grades[0].subjects[0].gender_assessment[0] = {
      gender: 'Male',
      assessed_student_count: 3,
      pre_assessment_score: 50,
      post_assessment_score: 80,
      learning_improvement_percentage: 60,
      time_usage_minutes: 30,
      pre_assessment_date: '2026-07-11',
      post_assessment_date: '2026-10-11',
    };
    update.schools[0].grades[0].subjects[0].gender_assessment.push({
      ...update.schools[0].grades[0].subjects[0].gender_assessment[0],
      gender: 'Female',
      assessed_student_count: 1,
    });
    const updated = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(update)
      .expect(201);
    expect(
      (updated.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_assessment_records_inserted: 1,
      total_assessment_records_updated: 1,
    });
    const after = await repository.findOneByOrFail({
      pal_program_id: programId,
      subject: 'Mathematics',
      gender: 'Male',
    });
    expect(after.assessment_fact_id).toBe(before.assessment_fact_id);
    expect(after.created_at).toEqual(before.created_at);
    expect(after.assessed_student_count).toBe(3);
    expect(Number(after.pre_assessment_score)).toBe(50);
    expect(Number(after.post_assessment_score)).toBe(80);
    expect(Number(after.learning_improvement_percentage)).toBe(60);
    expect(after.time_usage_minutes).toBe(30);
    expect(after.pre_assessment_date).toBe('2026-07-11');
    expect(after.post_assessment_date).toBe('2026-10-11');
    expect(await repository.countBy({ pal_program_id: programId })).toBe(3);
    expect(
      await repository.countBy({
        pal_program_id: programId,
        subject: 'English',
      }),
    ).toBe(1);

    const repeat = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(update)
      .expect(201);
    expect(
      (repeat.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_assessment_records_inserted: 0,
      total_assessment_records_updated: 2,
    });
    expect(
      await repository.countBy({
        pal_program_id: programId,
        grade: '2',
        subject: 'Mathematics',
      }),
    ).toBe(2);

    const beforeInvalidWrite = await repository.findOneByOrFail({
      pal_program_id: programId,
      subject: 'Mathematics',
      gender: 'Male',
    });
    const beforeInvalidFacts = await repository.findBy({
      pal_program_id: programId,
    });
    const invalidWrite = structuredClone(update);
    invalidWrite.schools[0].grades[0].subjects[0].gender_assessment[0].post_assessment_score = 90;
    invalidWrite.schools[0].grades[0].subjects[0].gender_assessment[1].time_usage_minutes =
      -1;
    await expect(
      app.get(PalAssessmentService).ingest(invalidWrite),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await repository.findOneByOrFail({
        pal_program_id: programId,
        subject: 'Mathematics',
        gender: 'Male',
      }),
    ).toEqual(beforeInvalidWrite);
    expect(await repository.findBy({ pal_program_id: programId })).toEqual(
      beforeInvalidFacts,
    );

    const distinct = structuredClone(body);
    distinct.schools[0].grades[0].subjects = [
      distinct.schools[0].grades[0].subjects[0],
    ];
    distinct.schools[0].grades[0].grade = '3';
    const secondSchool = structuredClone(distinct.schools[0]);
    secondSchool.udise_code = '99010100102';
    secondSchool.grades[0].grade = '2';
    distinct.schools.push(secondSchool);
    const distinctResult = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(distinct)
      .expect(201);
    expect(
      (distinctResult.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_assessment_records_inserted: 2,
      total_assessment_records_updated: 0,
    });

    const other = structuredClone(body);
    other.pal_program_id = extraProgramIds[0];
    other.schools[0].grades[0].subjects = [
      other.schools[0].grades[0].subjects[0],
    ];
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(other)
      .expect(201);
    expect(
      await repository.countBy({ pal_program_id: other.pal_program_id }),
    ).toBe(1);
    expect(
      await repository.findOneByOrFail({
        pal_program_id: other.pal_program_id,
      }),
    ).toMatchObject({ assessed_student_count: 2 });
    expect(
      await repository.findOneByOrFail({
        pal_program_id: programId,
        udise_code: '99010100101',
        grade: '2',
        subject: 'Mathematics',
        gender: 'Male',
      }),
    ).toEqual(beforeInvalidWrite);

    const concurrent = structuredClone(update);
    concurrent.schools[0].grades[0].subjects[0].gender_assessment = [
      {
        ...concurrent.schools[0].grades[0].subjects[0].gender_assessment[0],
        gender: 'Other',
        assessed_student_count: 0,
      },
    ];
    const responses = await Promise.all(
      [concurrent, concurrent].map((payload) =>
        request(app.getHttpServer() as App)
          .post('/api/v1/pal/assessment')
          .send(payload)
          .expect(201),
      ),
    );
    expect(
      responses
        .map(
          (response) =>
            (
              response.body as {
                data: { total_assessment_records_inserted: number };
              }
            ).data.total_assessment_records_inserted,
        )
        .sort(),
    ).toEqual([0, 1]);
    expect(
      await repository.countBy({
        pal_program_id: programId,
        subject: 'Mathematics',
        gender: 'Other',
      }),
    ).toBe(1);
  });

  it('inserts empty assessment fields, clears them on updates, and validates supplied values', async () => {
    const optionalFields = [
      'pre_assessment_score',
      'post_assessment_score',
      'time_usage_minutes',
      'pre_assessment_date',
      'post_assessment_date',
    ];
    const emptyFields = Object.fromEntries(
      optionalFields.map((field) => [field, null]),
    );
    const validFields = {
      pre_assessment_score: 40,
      post_assessment_score: 60,
      time_usage_minutes: 20,
      pre_assessment_date: '2026-07-10',
      post_assessment_date: '2026-10-10',
    };
    const payload = (fields: Record<string, unknown>) => ({
      pal_program_id: programId,
      state_code: '99',
      schools: [
        {
          udise_code: '99010100101',
          grades: [
            {
              grade: '2',
              subjects: [
                {
                  subject: 'English',
                  gender_assessment: [
                    {
                      gender: 'Female',
                      assessed_student_count: 1,
                      learning_improvement_percentage: 50,
                      ...fields,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const post = (fields: Record<string, unknown>) =>
      request(app.getHttpServer() as App)
        .post('/api/v1/pal/assessment')
        .send(payload(fields));
    const repository = dataSource.getRepository(AssessmentFact);
    const scope = {
      pal_program_id: programId,
      udise_code: '99010100101',
      grade: '2',
      subject: 'English',
      gender: 'Female',
    };

    const response = await post(emptyFields).expect(201);
    expect(
      (response.body as { data: Record<string, unknown> }).data,
    ).toMatchObject({
      total_assessment_records_inserted: 1,
      total_assessment_records_updated: 0,
    });
    const inserted = await repository.findOneByOrFail(scope);
    expect(inserted).toMatchObject(emptyFields);
    for (const empty of [undefined, null, '', ' \t ']) {
      await post(validFields).expect(201);
      await post(
        Object.fromEntries(optionalFields.map((field) => [field, empty])),
      ).expect(201);
      expect(await repository.findOneByOrFail(scope)).toMatchObject({
        ...emptyFields,
        assessment_fact_id: inserted.assessment_fact_id,
      });
    }

    await post({
      pre_assessment_score: null,
      post_assessment_score: 60,
      time_usage_minutes: 0,
      pre_assessment_date: '2026-07-10',
      post_assessment_date: null,
    }).expect(201);
    const beforeInvalid = await repository.findOneByOrFail(scope);
    expect(beforeInvalid).toMatchObject({
      pre_assessment_score: null,
      time_usage_minutes: 0,
      pre_assessment_date: '2026-07-10',
      post_assessment_date: null,
    });
    expect(Number(beforeInvalid.post_assessment_score)).toBe(60);

    for (const fields of [
      {
        pre_assessment_score: Number(process.env.ASSESSMENT_SCORE_MIN) - 1,
        post_assessment_score: null,
      },
      {
        pre_assessment_score: null,
        post_assessment_score: Number(process.env.ASSESSMENT_SCORE_MAX) + 1,
      },
      { pre_assessment_date: '2026-10-10', post_assessment_date: '2026-07-10' },
      { time_usage_minutes: -1 },
      { pre_assessment_date: null, post_assessment_date: '2026-02-30' },
    ]) {
      await post(fields).expect(400);
      expect(await repository.findOneByOrFail(scope)).toEqual(beforeInvalid);
    }
    await post({
      pre_assessment_score: 40,
      post_assessment_score: null,
      pre_assessment_date: null,
      post_assessment_date: '2026-10-10',
    }).expect(201);
    expect(await repository.findOneByOrFail(scope)).toMatchObject({
      post_assessment_score: null,
      time_usage_minutes: null,
      pre_assessment_date: null,
      post_assessment_date: '2026-10-10',
    });
  });

  it('creates and reverts the consolidated schema in an isolated schema', async () => {
    if (dataSource.options.type !== 'postgres') {
      throw new Error('PAL migration tests require PostgreSQL');
    }
    const schema = `baseline_${randomUUID().replaceAll('-', '')}`;
    const baselineSource = new DataSource({
      ...dataSource.options,
      schema,
    });
    await baselineSource.initialize();
    const runner = baselineSource.createQueryRunner();
    await runner.startTransaction();
    try {
      const migration = new CreatePalSchema1796500000000();
      await migration.up(runner);
      const tables = await runner.manager.query<Array<{ table_name: string }>>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = $1 ORDER BY table_name`,
        [schema],
      );
      expect(tables.map((row) => row.table_name)).toEqual([
        'pal_academic_year_master',
        'pal_assessment_fact',
        'pal_enrolment_submission',
        'pal_program_grade',
        'pal_program_master',
        'pal_program_subject',
        'pal_student_enrolment',
        'pal_teacher_enrolment',
      ]);
      const columns = await runner.manager.query<
        Array<{ column_name: string; is_nullable: string }>
      >(
        `SELECT column_name, is_nullable FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'pal_assessment_fact'`,
        [schema],
      );
      for (const column of [
        'pre_assessment_score',
        'post_assessment_score',
        'time_usage_minutes',
        'pre_assessment_date',
        'post_assessment_date',
      ]) {
        expect(columns).toContainEqual({
          column_name: column,
          is_nullable: 'YES',
        });
      }
      expect(columns.map((column) => column.column_name)).not.toEqual(
        expect.arrayContaining([
          'submission_reference',
          'assessment_submission_id',
        ]),
      );
      await expect(migration.up(runner)).rejects.toThrow(
        /fresh database schema/,
      );
      await migration.down(runner);
      const remaining = await runner.manager.query<
        Array<{ table_name: string }>
      >(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = $1`,
        [schema],
      );
      expect(remaining).toEqual([]);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await baselineSource.destroy();
    }
  });
});
