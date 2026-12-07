import { MigrationInterface, QueryRunner } from 'typeorm';
import { getDatabaseSchema } from '../database-schema';

/**
 * Replaces pal_assessment_fact.assessed_student_count with
 * pre_assessed_student_count (existing values are kept) and adds
 * post_assessed_student_count. Rows saved before this migration have no
 * post-assessment count, so that column allows NULL; the API requires it
 * on every new or updated record.
 */
export class PrePostAssessedCounts1796900000000 implements MigrationInterface {
  name = 'PrePostAssessedCounts1796900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await this.dropColumnChecks(queryRunner, schema, 'assessed_student_count');
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_assessment_fact
        RENAME COLUMN assessed_student_count TO pre_assessed_student_count;
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD CONSTRAINT ck_pal_assessment_fact_pre_assessed_count
        CHECK (pre_assessed_student_count >= 0);
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD COLUMN post_assessed_student_count integer NULL;
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD CONSTRAINT ck_pal_assessment_fact_post_assessed_count
        CHECK (post_assessed_student_count >= 0);
    `);
  }

  // Reverting discards every post_assessed_student_count value.
  public async down(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_assessment_fact
        DROP CONSTRAINT IF EXISTS ck_pal_assessment_fact_post_assessed_count;
      ALTER TABLE "${schema}".pal_assessment_fact
        DROP COLUMN post_assessed_student_count;
      ALTER TABLE "${schema}".pal_assessment_fact
        DROP CONSTRAINT IF EXISTS ck_pal_assessment_fact_pre_assessed_count;
      ALTER TABLE "${schema}".pal_assessment_fact
        RENAME COLUMN pre_assessed_student_count TO assessed_student_count;
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD CONSTRAINT pal_assessment_fact_assessed_student_count_check
        CHECK (assessed_student_count >= 0);
    `);
  }

  // Check constraint names differ between fresh and adopted legacy schemas,
  // so find the checks on the column instead of relying on a name.
  private async dropColumnChecks(
    queryRunner: QueryRunner,
    schema: string,
    column: string,
  ): Promise<void> {
    const constraints = await queryRunner.manager.query<
      Array<{ conname: string }>
    >(
      `SELECT c.conname
       FROM pg_constraint c
       JOIN pg_attribute a
         ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.conrelid = $1::regclass
         AND c.contype = 'c'
         AND a.attname = $2`,
      [`"${schema}".pal_assessment_fact`, column],
    );
    for (const { conname } of constraints) {
      await queryRunner.query(
        `ALTER TABLE "${schema}".pal_assessment_fact DROP CONSTRAINT "${conname.replaceAll('"', '""')}"`,
      );
    }
  }

  private getSchema(queryRunner: QueryRunner): string {
    const options = queryRunner.connection.options;
    if (options.type !== 'postgres') {
      throw new Error('PAL migrations require PostgreSQL');
    }
    return getDatabaseSchema(options.schema);
  }
}
