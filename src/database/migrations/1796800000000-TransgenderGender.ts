import { MigrationInterface, QueryRunner } from 'typeorm';
import { getDatabaseSchema } from '../database-schema';

const TABLES = ['pal_student_enrolment', 'pal_assessment_fact'] as const;

/**
 * Replaces the gender value 'Other' with 'Transgender'. The only allowed
 * genders are Male, Female and Transgender. The column is widened because
 * 'Transgender' is longer than the previous varchar(10).
 */
export class TransgenderGender1796800000000 implements MigrationInterface {
  name = 'TransgenderGender1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    for (const table of TABLES) {
      await this.dropGenderChecks(queryRunner, schema, table);
      await queryRunner.query(`
        ALTER TABLE "${schema}".${table} ALTER COLUMN gender TYPE varchar(20);
        UPDATE "${schema}".${table} SET gender = 'Transgender' WHERE gender = 'Other';
        ALTER TABLE "${schema}".${table}
          ADD CONSTRAINT ck_${table}_gender
          CHECK (gender IN ('Male', 'Female', 'Transgender'));
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    for (const table of TABLES) {
      await queryRunner.query(`
        ALTER TABLE "${schema}".${table} DROP CONSTRAINT IF EXISTS ck_${table}_gender;
        UPDATE "${schema}".${table} SET gender = 'Other' WHERE gender = 'Transgender';
        ALTER TABLE "${schema}".${table} ALTER COLUMN gender TYPE varchar(10);
        ALTER TABLE "${schema}".${table}
          ADD CONSTRAINT ${table}_gender_check
          CHECK (gender IN ('Male', 'Female', 'Other'));
      `);
    }
  }

  // Check constraint names differ between fresh and adopted legacy schemas,
  // so find every check constraint on the gender column by its definition.
  private async dropGenderChecks(
    queryRunner: QueryRunner,
    schema: string,
    table: string,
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
         AND a.attname = 'gender'`,
      [`"${schema}".${table}`],
    );
    for (const { conname } of constraints) {
      await queryRunner.query(
        `ALTER TABLE "${schema}".${table} DROP CONSTRAINT "${conname.replaceAll('"', '""')}"`,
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
