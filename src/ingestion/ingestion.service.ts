import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import PgBoss from 'pg-boss';
import { DataSource, EntityManager } from 'typeorm';
import {
  DEFAULT_PGBOSS_SCHEMA,
  DEFAULT_SCHOOLS_PER_BATCH,
} from '../config/environment';
import { getDatabaseSchema } from '../database/database-schema';
import { CreateAssessmentDto } from '../pal-assessment/dto/create-assessment.dto';
import { PalAssessmentService } from '../pal-assessment/pal-assessment.service';
import { CreateEnrolmentDto } from '../pal-enrolment/dto/create-enrolment.dto';
import { PalEnrolmentService } from '../pal-enrolment/pal-enrolment.service';

type IngestionJob =
  | { kind: 'enrolment'; payload: CreateEnrolmentDto }
  | { kind: 'assessment'; payload: CreateAssessmentDto };

type QueuedJobRow = {
  id: string;
  data: IngestionJob;
  state: string;
  createdon: Date;
  completedon: Date | null;
};

const QUEUE = 'pal-ingestion';

@Injectable()
export class IngestionService
  implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(IngestionService.name);
  private readonly boss: PgBoss;
  private readonly schema: string;
  private readonly queueSchema: string;
  private readonly schoolsPerBatch: number;

  constructor(
    private readonly dataSource: DataSource,
    private readonly moduleRef: ModuleRef,
    config: ConfigService,
  ) {
    const options = dataSource.options;
    if (options.type !== 'postgres') {
      throw new Error('PAL ingestion requires PostgreSQL');
    }
    this.schema = getDatabaseSchema(options.schema);
    this.queueSchema =
      config.get<string>('PGBOSS_SCHEMA') ?? DEFAULT_PGBOSS_SCHEMA;
    this.schoolsPerBatch = Number(
      config.get<string | number>('SCHOOLS_PER_BATCH') ??
        DEFAULT_SCHOOLS_PER_BATCH,
    );
    this.boss = new PgBoss({
      host: options.host,
      port: options.port,
      database: options.database,
      user: options.username,
      password:
        typeof options.password === 'string' ? options.password : undefined,
      schema: this.queueSchema,
      retentionDays: 7,
      deleteAfterDays: 7,
      retryLimit: 2,
      retryDelay: 10,
    });
    this.boss.on('error', (error) =>
      this.logger.error('Ingestion queue error', error.stack),
    );
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
  }

  async onApplicationBootstrap(): Promise<void> {
    const enrolment = this.moduleRef.get(PalEnrolmentService, {
      strict: false,
    });
    const assessment = this.moduleRef.get(PalAssessmentService, {
      strict: false,
    });
    for (let worker = 0; worker < 4; worker++) {
      await this.boss.work<IngestionJob>(
        QUEUE,
        { newJobCheckIntervalSeconds: 1 },
        async (job) => {
          try {
            const { payload } = job.data;
            for (
              let offset = 0;
              offset < payload.schools.length;
              offset += this.schoolsPerBatch
            ) {
              if (job.data.kind === 'enrolment') {
                await enrolment.ingest(
                  {
                    ...job.data.payload,
                    schools: job.data.payload.schools.slice(
                      offset,
                      offset + this.schoolsPerBatch,
                    ),
                  },
                  { totalSchoolsReceived: payload.schools.length },
                );
              } else {
                await assessment.ingest({
                  ...job.data.payload,
                  schools: job.data.payload.schools.slice(
                    offset,
                    offset + this.schoolsPerBatch,
                  ),
                });
              }
            }
          } catch (error: unknown) {
            this.logger.error(
              `Ingestion job ${job.id} failed`,
              error instanceof Error ? error.stack : String(error),
            );
            throw error;
          }
        },
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss.stop({ graceful: true });
  }

  async submit(
    job: IngestionJob,
    validate: (manager: EntityManager) => Promise<unknown>,
  ): Promise<{ status: 'submitted'; job_id: string }> {
    return this.dataSource.transaction(async (manager) => {
      await validate(manager);
      if (job.kind === 'enrolment') {
        const rows: Array<{ pal_program_id: string }> = await manager.query(
          `INSERT INTO "${this.schema}".pal_enrolment_reference (submission_reference, pal_program_id)
           VALUES ($1, $2)
           ON CONFLICT (submission_reference) DO UPDATE
           SET pal_program_id = EXCLUDED.pal_program_id
           WHERE pal_enrolment_reference.pal_program_id = EXCLUDED.pal_program_id
           RETURNING pal_program_id`,
          [job.payload.submission_reference, job.payload.pal_program_id],
        );
        if (rows.length === 0) {
          throw new ConflictException(
            'submission_reference belongs to another PAL programme',
          );
        }
      }
      const id = await this.boss.send(QUEUE, job, {
        db: {
          executeSql: async (text: string, values: unknown[]) => {
            const rows: unknown[] = await manager.query(text, values);
            return { rows, rowCount: rows.length };
          },
        },
      });
      if (!id) {
        throw new Error('Ingestion job could not be queued');
      }
      return { status: 'submitted', job_id: id };
    });
  }

  // Looks up this service's jobs only; the queue schema is shared with other services.
  private async findJob(
    id: string,
  ): Promise<(QueuedJobRow & { archived: boolean }) | undefined> {
    for (const [table, archived] of [
      ['job', false],
      ['archive', true],
    ] as const) {
      const rows: QueuedJobRow[] = await this.dataSource.query(
        `SELECT id, data, state, createdon, completedon
         FROM "${this.queueSchema}".${table}
         WHERE id = $1 AND name = $2`,
        [id, QUEUE],
      );
      if (rows.length > 0) return { ...rows[0], archived };
    }
    return undefined;
  }

  async getStatus(id: string, stateCode: string) {
    const job = await this.findJob(id);
    if (!job || job.data.payload.state_code !== stateCode) {
      throw new NotFoundException('Ingestion job does not exist');
    }
    const expired =
      job.archived && (job.state === 'created' || job.state === 'retry');
    return {
      job_id: job.id,
      type: job.data.kind,
      status: expired ? 'expired' : job.state,
      created_at: job.createdon,
      completed_at: job.completedon,
      ...(expired
        ? {
            error: {
              code: 'INGESTION_EXPIRED',
              message:
                'Background ingestion expired before completion; some batches may have been applied',
            },
          }
        : job.state === 'failed'
          ? {
              error: {
                code: 'INGESTION_FAILED',
                message:
                  'Background ingestion failed; some batches may have been applied',
              },
            }
          : {}),
    };
  }
}
