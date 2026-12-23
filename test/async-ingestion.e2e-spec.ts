import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { configureHttpApp } from '../src/configure-http-app';
import PgBoss from 'pg-boss';
import { createDatabaseOptions } from '../src/database/database-options';
import {
  AcademicYear,
  AssessmentFact,
  PalProgram,
  StudentEnrolment,
} from '../src/database/entities';
import { CreatePalSchema1796500000000 } from '../src/database/migrations/1796500000000-CreatePalSchema';
import { CreatePalMasters1796600000000 } from '../src/database/migrations/1796600000000-CreatePalMasters';
import { IngestionService } from '../src/ingestion/ingestion.service';
import {
  createTestMasterSchema,
  dropTestMasterSchema,
  testMasterSchemaName,
} from './master-schema';
import { PalAssessmentService } from '../src/pal-assessment/pal-assessment.service';
import { PalEnrolmentService } from '../src/pal-enrolment/pal-enrolment.service';

const database = process.env.TEST_DB_DATABASE;
const describeWithDatabase = database?.endsWith('_test')
  ? describe
  : describe.skip;

describeWithDatabase('Asynchronous PAL ingestion', () => {
  let app: INestApplication;
  let source: DataSource;
  let schema: string;
  let queueSchema: string;
  let masterSchema: string;
  let createdMasterSchema = false;
  let programId: string;
  let createdSchema = false;
  let createdQueueSchema = false;

  const assessment = () => ({
    pal_program_id: programId,
    state_code: '00',
    schools: [
      {
        udise_code: '00010100101',
        grades: [
          {
            grade: '2',
            subjects: [
              {
                subject: 'MATH',
                gender_assessment: [
                  {
                    gender: 'Male',
                    pre_assessed_student_count: 7,
                    post_assessed_student_count: 8,
                    learning_improvement_percentage: 10,
                    time_usage_minutes: 15,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const enrolment = () => ({
    pal_program_id: programId,
    state_code: '00',
    submission_reference: 'ENR-ASYNC',
    schools: [
      {
        udise_code: '00010100101',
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
                subject: 'MATH',
                gender_wise: [{ gender: 'Male', student_count: 2 }],
              },
            ],
          },
        ],
      },
    ],
  });

  async function waitForJob(id: string): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const response = await request(app.getHttpServer() as App)
        .get(`/api/v1/pal/submissions/${id}`)
        .expect(200);
      const body = response.body as { status: string };
      if (body.status === 'completed') return;
      if (body.status === 'failed' || body.status === 'cancelled') {
        throw new Error(`Ingestion job ended with ${body.status}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('Ingestion job did not complete');
  }

  beforeAll(async () => {
    if (!database?.endsWith('_test') || !process.env.TEST_DB_USERNAME) {
      throw new Error(
        'A dedicated TEST_DB_DATABASE ending in _test is required',
      );
    }
    schema = `async_${randomUUID().replaceAll('-', '')}`;
    queueSchema = `pgboss_${randomUUID().replaceAll('-', '')}`;
    masterSchema = testMasterSchemaName();
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DB_HOST: process.env.TEST_DB_HOST ?? 'localhost',
      DB_PORT: process.env.TEST_DB_PORT ?? '5432',
      DB_DATABASE: database,
      DB_USERNAME: process.env.TEST_DB_USERNAME,
      DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? '',
      DB_SCHEMA: schema,
      PGBOSS_SCHEMA: queueSchema,
      MASTER_SCHEMA: masterSchema,
      DB_SYNCHRONIZE: 'false',
      DB_LOGGING: 'false',
      AUTH_ENABLED: 'false',
      ASSESSMENT_SCORE_MIN: '0',
      ASSESSMENT_SCORE_MAX: '100',
    });
    source = new DataSource(createDatabaseOptions(process.env));
    await source.initialize();
    await source.query(`CREATE SCHEMA "${schema}"`);
    createdSchema = true;
    const queueSchemas: Array<{ name: string | null }> = await source.query(
      'SELECT to_regnamespace($1) AS name',
      [queueSchema],
    );
    if (queueSchemas[0].name) {
      throw new Error('Isolated queue schema already exists');
    }
    await source.runMigrations();
    await source.getRepository(AcademicYear).insert({
      academic_year_code: '2026-27',
      academic_year_name: '2026-27',
      is_active: true,
    });
    await createTestMasterSchema(
      source,
      masterSchema,
      [{ code: 'HI', name: 'Hindi' }],
      [{ code: 'MATH', name: 'Mathematics' }],
    );
    createdMasterSchema = true;

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app);
    createdQueueSchema = true;
    await app.init();
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/programs')
      .send({
        state_code: '00',
        pal_program_name: 'Asynchronous programme',
        academic_year: '2026-27',
        pal_application_name: 'Test',
        pal_platform_medium: 1,
        pal_medium_of_instructions: ['HI'],
        integration_mechanism: 'API',
        technical_architecture: 'Test',
        grades_covered: ['2'],
        pal_subjects_covered: ['MATH'],
        teacher_dashboard_availability: true,
      })
      .expect(201);
    programId = (response.body as { pal_program_id: string }).pal_program_id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (source?.isInitialized) {
      if (createdQueueSchema) {
        await source.query(`DROP SCHEMA IF EXISTS "${queueSchema}" CASCADE`);
      }
      if (createdSchema) {
        await source.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      }
      if (createdMasterSchema) {
        await dropTestMasterSchema(source, masterSchema);
      }
      await source.destroy();
    }
  }, 60_000);

  it('queues an assessment without student enrolment and exposes its final status', async () => {
    expect(await source.getRepository(StudentEnrolment).count()).toBe(0);
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(assessment())
      .expect(202);
    const body = response.body as { status: string; job_id: string };
    expect(body.status).toBe('submitted');
    await waitForJob(body.job_id);
    expect(
      await source.getRepository(AssessmentFact).findOneByOrFail({
        pal_program_id: programId,
        subject: 'MATH',
        gender: 'Male',
      }),
    ).toMatchObject({
      pre_assessed_student_count: 7,
      post_assessed_student_count: 8,
    });
  }, 40_000);

  it('rejects invalid submissions synchronously and queues valid enrolment', async () => {
    const invalid = enrolment();
    invalid.schools[0].student_enrolment[0].subjects[0].subject = 'UNKNOWN';
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(invalid)
      .expect(400);
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(enrolment())
      .expect(202);
    await waitForJob((response.body as { job_id: string }).job_id);
    expect(
      await source.getRepository(StudentEnrolment).findOneByOrFail({
        pal_program_id: programId,
        subject: 'MATH',
        gender: 'Male',
      }),
    ).toMatchObject({ student_count: 2 });
  }, 40_000);

  it('stores the programme medium code', async () => {
    const program = await source
      .getRepository(PalProgram)
      .findOneByOrFail({ pal_program_id: programId });
    expect(program.pal_medium_of_instructions).toEqual(['HI']);
  });

  it('validates and queues an assessment larger than the default body limit', async () => {
    const example = assessment();
    const schools = Array.from({ length: 600 }, (_, index) => ({
      ...example.schools[0],
      udise_code: String(index + 1).padStart(11, '0'),
    }));
    const payload = { ...example, schools };
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeGreaterThan(
      100 * 1024,
    );
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(payload)
      .expect(202);
    await waitForJob((response.body as { job_id: string }).job_id);
    expect(
      await source.getRepository(AssessmentFact).countBy({
        pal_program_id: programId,
      }),
    ).toBeGreaterThanOrEqual(600);
  }, 60_000);

  it('rejects unknown master codes and hides other states jobs', async () => {
    const registration = {
      state_code: '01',
      pal_program_name: 'Other state',
      academic_year: '2026-27',
      pal_application_name: 'Test',
      pal_platform_medium: 1,
      pal_medium_of_instructions: ['HI'],
      integration_mechanism: 'API',
      technical_architecture: 'Test',
      grades_covered: ['2'],
      pal_subjects_covered: ['MATH'],
      teacher_dashboard_availability: true,
    };
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/programs')
      .send({ ...registration, pal_medium_of_instructions: ['UNKNOWN'] })
      .expect(400);
    await request(app.getHttpServer() as App)
      .post('/api/v1/pal/programs')
      .send({ ...registration, pal_subjects_covered: ['UNKNOWN'] })
      .expect(400);
    const programme = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/programs')
      .send(registration)
      .expect(201);
    const otherId = (programme.body as { pal_program_id: string })
      .pal_program_id;
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send({ ...assessment(), pal_program_id: otherId, state_code: '01' })
      .expect(202);
    await request(app.getHttpServer() as App)
      .get(
        `/api/v1/pal/submissions/${(response.body as { job_id: string }).job_id}`,
      )
      .expect(404);
    const jobId = (response.body as { job_id: string }).job_id;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const job = await app.get(IngestionService).getStatus(jobId, '01');
      if (job.status === 'completed') return;
      if (job.status === 'failed') throw new Error('Other state job failed');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('Other state job did not complete');
  }, 40_000);

  it('reserves an enrolment reference while its first job is pending', async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const service = app.get(PalEnrolmentService);
    const original = service.ingest.bind(
      service,
    ) as PalEnrolmentService['ingest'];
    const spy = jest
      .spyOn(service, 'ingest')
      .mockImplementation(async (dto, options) => {
        if (!options?.validateOnly) {
          markStarted();
          await gate;
        }
        return original(dto, options);
      });
    try {
      const submitted = await request(app.getHttpServer() as App)
        .post('/api/v1/pal/enrolment')
        .send({ ...enrolment(), submission_reference: 'ENR-PENDING' })
        .expect(202);
      await started;
      const other = await source.getRepository(PalProgram).findOneByOrFail({
        state_code: '01',
      });
      await request(app.getHttpServer() as App)
        .post('/api/v1/pal/enrolment')
        .send({
          ...enrolment(),
          submission_reference: 'ENR-PENDING',
          pal_program_id: other.pal_program_id,
          state_code: '01',
        })
        .expect(409);
      release();
      await waitForJob((submitted.body as { job_id: string }).job_id);
    } finally {
      release();
      spy.mockRestore();
    }
  }, 40_000);

  it('returns before background writes finish', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = app.get(PalAssessmentService);
    const original = service.ingest.bind(
      service,
    ) as PalAssessmentService['ingest'];
    const spy = jest
      .spyOn(service, 'ingest')
      .mockImplementation(async (dto, options) => {
        if (!options?.validateOnly) await gate;
        return original(dto, options);
      });
    const body = assessment();
    body.schools[0].udise_code = '00010100999';
    try {
      const response = await request(app.getHttpServer() as App)
        .post('/api/v1/pal/assessment')
        .send(body)
        .expect(202);
      expect(
        await source.getRepository(AssessmentFact).findOneBy({
          pal_program_id: programId,
          udise_code: '00010100999',
        }),
      ).toBeNull();
      release();
      await waitForJob((response.body as { job_id: string }).job_id);
      expect(
        await source.getRepository(AssessmentFact).findOneBy({
          pal_program_id: programId,
          udise_code: '00010100999',
        }),
      ).not.toBeNull();
    } finally {
      release();
      spy.mockRestore();
    }
  }, 40_000);

  it('processes multiple school batches with the original submission school count', async () => {
    const body = enrolment();
    body.submission_reference = 'ENR-MULTI-BATCH';
    body.schools = Array.from({ length: 26 }, (_, index) => ({
      ...structuredClone(body.schools[0]),
      udise_code: String(10001000 + index).padStart(11, '0'),
    }));
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/enrolment')
      .send(body)
      .expect(202);
    await waitForJob((response.body as { job_id: string }).job_id);
    const rows: Array<{ count: string; schools: number }> = await source.query(
      `SELECT count(*)::text AS count, max(s.total_schools_received) AS schools
       FROM "${schema}".pal_student_enrolment f
       JOIN "${schema}".pal_enrolment_submission s USING (enrolment_submission_id)
       WHERE s.submission_reference = $1`,
      [body.submission_reference],
    );
    expect(rows).toEqual([{ count: '26', schools: 26 }]);
  }, 40_000);

  it('rolls back reference reservations when queue submission fails', async () => {
    const queue = app.get(IngestionService);
    const boss = Reflect.get(queue, 'boss') as PgBoss;
    const spy = jest
      .spyOn(boss, 'send')
      .mockRejectedValueOnce(new Error('queue unavailable'));
    const body = enrolment();
    body.submission_reference = 'ENR-QUEUE-FAILURE';
    try {
      await request(app.getHttpServer() as App)
        .post('/api/v1/pal/enrolment')
        .send(body)
        .expect(500);
      const rows: Array<{ count: string }> = await source.query(
        `SELECT count(*)::text AS count FROM "${schema}".pal_enrolment_reference
         WHERE submission_reference = $1`,
        [body.submission_reference],
      );
      expect(rows).toEqual([{ count: '0' }]);
    } finally {
      spy.mockRestore();
    }
  });

  it('reports a background failure without leaking its details', async () => {
    let release!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const service = app.get(PalAssessmentService);
    const original = service.ingest.bind(
      service,
    ) as PalAssessmentService['ingest'];
    const spy = jest
      .spyOn(service, 'ingest')
      .mockImplementation(async (dto, options) => {
        if (options?.validateOnly) return original(dto, options);
        markStarted();
        await gate;
        throw new Error('private database detail');
      });
    try {
      const response = await request(app.getHttpServer() as App)
        .post('/api/v1/pal/assessment')
        .send(assessment())
        .expect(202);
      const jobId = (response.body as { job_id: string }).job_id;
      await started;
      await source.query(
        `UPDATE "${queueSchema}".job SET retrylimit = 0 WHERE id = $1`,
        [jobId],
      );
      release();
      const deadline = Date.now() + 30_000;
      let failed: { status: string; error?: { code: string } } | undefined;
      while (Date.now() < deadline) {
        const status = await request(app.getHttpServer() as App)
          .get(`/api/v1/pal/submissions/${jobId}`)
          .expect(200);
        const body = status.body as {
          status: string;
          error?: { code: string };
        };
        if (body.status === 'failed') {
          expect(JSON.stringify(body)).not.toContain('private database detail');
          failed = body;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      expect(failed).toMatchObject({
        status: 'failed',
        error: { code: 'INGESTION_FAILED' },
      });
    } finally {
      release();
      spy.mockRestore();
    }
  }, 40_000);

  it('reports an archived unprocessed job as expired', async () => {
    const response = await request(app.getHttpServer() as App)
      .post('/api/v1/pal/assessment')
      .send(assessment())
      .expect(202);
    const jobId = (response.body as { job_id: string }).job_id;
    await waitForJob(jobId);
    await source.query(
      `WITH moved AS (
         DELETE FROM "${queueSchema}".job WHERE id = $1 RETURNING *
       )
       INSERT INTO "${queueSchema}".archive
       SELECT moved.*, now() FROM moved`,
      [jobId],
    );
    await source.query(
      `UPDATE "${queueSchema}".archive SET state = 'created' WHERE id = $1`,
      [jobId],
    );
    const status = await request(app.getHttpServer() as App)
      .get(`/api/v1/pal/submissions/${jobId}`)
      .expect(200);
    expect(status.body).toMatchObject({
      status: 'expired',
      error: { code: 'INGESTION_EXPIRED' },
    });
  }, 40_000);

  it('adopts the known legacy migration history while preserving assessment data', async () => {
    if (source.options.type !== 'postgres') {
      throw new Error('PostgreSQL required');
    }
    const legacySchema = `legacy_${randomUUID().replaceAll('-', '')}`;
    const legacy = new DataSource({ ...source.options, schema: legacySchema });
    await legacy.initialize();
    const runner = legacy.createQueryRunner();
    let createdSchema = false;
    await runner.startTransaction();
    try {
      const baseline = new CreatePalSchema1796500000000();
      await baseline.up(runner);
      const table = `"${legacySchema}"`;
      await runner.query(`
        CREATE TABLE ${table}.pal_migrations (
          id serial PRIMARY KEY, timestamp bigint NOT NULL, name varchar NOT NULL
        );
        INSERT INTO ${table}.pal_migrations (timestamp, name) VALUES
          (1730000000000, 'CreatePalSchema1730000000000'),
          (1795000000000, 'ProgrammeEnrolmentUpsert1795000000000'),
          (1796000000000, 'ProgrammeAssessmentUpsert1796000000000'),
          (1796100000000, 'ProgrammeMediumArray1796100000000');
        CREATE TABLE ${table}.pal_assessment_submission (
          assessment_submission_id integer PRIMARY KEY,
          submission_reference varchar NOT NULL
        );
        ALTER TABLE ${table}.pal_assessment_fact
          ADD COLUMN assessment_submission_id integer NOT NULL
          REFERENCES ${table}.pal_assessment_submission(assessment_submission_id),
          ALTER COLUMN pre_assessment_score SET NOT NULL,
          ALTER COLUMN post_assessment_score SET NOT NULL,
          ALTER COLUMN time_usage_minutes SET NOT NULL,
          ALTER COLUMN pre_assessment_date SET NOT NULL,
          ALTER COLUMN post_assessment_date SET NOT NULL;
        INSERT INTO ${table}.pal_academic_year_master (academic_year_code, academic_year_name)
        VALUES ('2026-27', '2026-27');
        INSERT INTO ${table}.pal_program_master (
          pal_program_id, academic_year_id, state_code, pal_program_name,
          pal_application_name, pal_platform_medium, pal_medium_of_instructions,
          integration_mechanism, technical_architecture, teacher_dashboard_availability
        ) VALUES ('PAL-LEGACY', 1, '00', 'Legacy', 'Test', 'Mobile',
          ARRAY['Hindi'], 'API', 'Test', true);
        INSERT INTO ${table}.pal_program_subject (pal_program_id, subject)
        VALUES ('PAL-LEGACY', 'Mathematics');
        INSERT INTO ${table}.pal_assessment_submission VALUES (1, 'OLD-ASSESSMENT');
        INSERT INTO ${table}.pal_assessment_fact (
          assessment_submission_id, pal_program_id, udise_code, grade, subject,
          gender, assessed_student_count, learning_improvement_percentage,
          pre_assessment_score, post_assessment_score, time_usage_minutes,
          pre_assessment_date, post_assessment_date
        ) VALUES (1, 'PAL-LEGACY', '00010100101', '2', 'Mathematics', 'Male',
          2, 10, 30, 40, 20, '2026-01-01', '2026-02-01');
      `);
      await runner.query(
        `UPDATE ${table}.pal_migrations SET name = 'UnknownMigration' WHERE timestamp = 1796100000000`,
      );
      await expect(baseline.up(runner)).rejects.toThrow(
        'does not match the supported legacy migration history',
      );
      await runner.query(
        `UPDATE ${table}.pal_migrations SET name = 'ProgrammeMediumArray1796100000000' WHERE timestamp = 1796100000000`,
      );
      await runner.commitTransaction();
      createdSchema = true;
      const migrations = await legacy.runMigrations();
      expect(migrations.map((migration) => migration.name)).toEqual([
        'CreatePalSchema1796500000000',
        'CreatePalMasters1796600000000',
        'UseSharedMasters1796700000000',
        'TransgenderGender1796800000000',
        'PrePostAssessedCounts1796900000000',
        'OptionalTeacherAndAssessmentFields1797000000000',
        'PlatformMediumMaster1797100000000',
      ]);
      const results = await runner.manager.query<
        Array<{
          submission_reference: string;
          assessment_submission_id: number;
        }>
      >(`
        SELECT s.submission_reference, f.assessment_submission_id
        FROM ${table}.pal_assessment_fact f
        JOIN ${table}.pal_assessment_submission s USING (assessment_submission_id)
      `);
      expect(results).toEqual([
        { submission_reference: 'OLD-ASSESSMENT', assessment_submission_id: 1 },
      ]);
      await runner.query(`
        INSERT INTO ${table}.pal_assessment_fact (
          pal_program_id, udise_code, grade, subject, gender,
          pre_assessed_student_count, post_assessed_student_count,
          learning_improvement_percentage
        ) SELECT 'PAL-LEGACY', '00010100102', '2', subject, 'Male', 1, 1, 0
          FROM ${table}.pal_program_subject;
      `);
      await expect(baseline.down(runner)).rejects.toThrow(
        'Cannot revert an adopted legacy PAL baseline',
      );
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
      if (createdSchema) {
        await legacy.query(`DROP SCHEMA "${legacySchema}" CASCADE`);
      }
      await legacy.destroy();
    }
  }, 40_000);

  it('migrates existing names into stable codes and reverses them without losing facts', async () => {
    const legacySchema = `legacy_${randomUUID().replaceAll('-', '')}`;
    if (source.options.type !== 'postgres') {
      throw new Error('PostgreSQL required');
    }
    const legacy = new DataSource({ ...source.options, schema: legacySchema });
    await legacy.initialize();
    const runner = legacy.createQueryRunner();
    await runner.startTransaction();
    try {
      await new CreatePalSchema1796500000000().up(runner);
      const table = `"${legacySchema}"`;
      await runner.query(`
        INSERT INTO ${table}.pal_academic_year_master (academic_year_code, academic_year_name)
        VALUES ('2026-27', '2026-27');
        INSERT INTO ${table}.pal_program_master (
          pal_program_id, academic_year_id, state_code, pal_program_name,
          pal_application_name, pal_platform_medium, pal_medium_of_instructions,
          integration_mechanism, technical_architecture, teacher_dashboard_availability
        ) VALUES ('PAL-LEGACY', 1, '00', 'Legacy', 'Test', 'Mobile',
          ARRAY['Hindi', 'English'], 'API', 'Test', true);
        INSERT INTO ${table}.pal_program_subject (pal_program_id, subject)
        VALUES ('PAL-LEGACY', 'Mathematics');
        INSERT INTO ${table}.pal_enrolment_submission (
          pal_program_id, state_code, submission_reference, total_schools_received
        ) VALUES ('PAL-LEGACY', '00', 'OLD-REF', 1);
        INSERT INTO ${table}.pal_student_enrolment (
          pal_program_id, enrolment_submission_id, udise_code, grade, subject, gender, student_count
        ) VALUES ('PAL-LEGACY', 1, '00010100101', '2', 'Mathematics', 'Male', 3);
        INSERT INTO ${table}.pal_assessment_fact (
          pal_program_id, udise_code, grade, subject, gender, assessed_student_count,
          learning_improvement_percentage
        ) VALUES ('PAL-LEGACY', '00010100101', '2', 'Mathematics', 'Male', 2, 10);
      `);
      const migration = new CreatePalMasters1796600000000();
      await migration.up(runner);
      const migrated = await runner.manager.query<
        Array<{ subjects: string[]; mediums: string[]; student_count: number }>
      >(`
        SELECT ARRAY[
          (SELECT subject FROM ${table}.pal_program_subject),
          (SELECT subject FROM ${table}.pal_student_enrolment),
          (SELECT subject FROM ${table}.pal_assessment_fact)
        ] AS subjects,
        (SELECT pal_medium_of_instructions FROM ${table}.pal_program_master) AS mediums,
        (SELECT student_count FROM ${table}.pal_student_enrolment) AS student_count
      `);
      expect(new Set(migrated[0].subjects).size).toBe(1);
      expect(migrated[0].subjects[0]).toMatch(/^LEGACY-S-/);
      expect(migrated[0].mediums).toHaveLength(2);
      expect(
        migrated[0].mediums.every((code) => code.startsWith('LEGACY-M-')),
      ).toBe(true);
      expect(migrated[0].student_count).toBe(3);
      await migration.down(runner);
      const restored = await runner.manager.query<
        Array<{ subject: string; mediums: string[] }>
      >(`
        SELECT (SELECT subject FROM ${table}.pal_student_enrolment) AS subject,
          (SELECT pal_medium_of_instructions FROM ${table}.pal_program_master) AS mediums
      `);
      expect(restored).toEqual([
        { subject: 'Mathematics', mediums: ['Hindi', 'English'] },
      ]);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
      await legacy.destroy();
    }
  }, 40_000);
});
