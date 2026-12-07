import { MigrationInterface, QueryRunner } from 'typeorm';
import { getDatabaseSchema, getMasterSchema } from '../database-schema';

/**
 * Medium and subject codes now come from the shared MASTER_SCHEMA
 * (rvsk_masters.medium_master and rvsk_masters.subject_master), which is
 * owned outside this project and is not created by these migrations.
 * This migration removes the PAL copies of those masters and the
 * foreign keys that pointed at them.
 */
export class UseSharedMasters1796700000000 implements MigrationInterface {
  name = 'UseSharedMasters1796700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_program_subject
        DROP CONSTRAINT IF EXISTS fk_pal_program_subject_master;
      ALTER TABLE "${schema}".pal_student_enrolment
        DROP CONSTRAINT IF EXISTS fk_pal_student_subject_master;
      ALTER TABLE "${schema}".pal_assessment_fact
        DROP CONSTRAINT IF EXISTS fk_pal_assessment_subject_master;
      DROP TABLE IF EXISTS "${schema}".pal_subject_master;
      DROP TABLE IF EXISTS "${schema}".pal_medium_master;
    `);
  }

  // Recreates the PAL masters from the shared masters, plus any code already
  // used by PAL data, so the subject foreign keys can be restored.
  public async down(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    const master = getMasterSchema(process.env.MASTER_SCHEMA || undefined);
    await queryRunner.query(`
      CREATE TABLE "${schema}".pal_medium_master (
        medium_code varchar(100) PRIMARY KEY,
        medium_name varchar(100) NOT NULL UNIQUE
      );
      CREATE TABLE "${schema}".pal_subject_master (
        subject_code varchar(100) PRIMARY KEY,
        subject_name varchar(100) NOT NULL UNIQUE
      );
      INSERT INTO "${schema}".pal_medium_master (medium_code, medium_name)
      SELECT medium_code, medium_name FROM "${master}".medium_master
      ON CONFLICT DO NOTHING;
      INSERT INTO "${schema}".pal_subject_master (subject_code, subject_name)
      SELECT subject_code, COALESCE(subject_name, subject_code)
      FROM "${master}".subject_master
      ON CONFLICT DO NOTHING;
      INSERT INTO "${schema}".pal_medium_master (medium_code, medium_name)
      SELECT DISTINCT code, code
      FROM "${schema}".pal_program_master,
        unnest(pal_medium_of_instructions) AS code
      ON CONFLICT DO NOTHING;
      INSERT INTO "${schema}".pal_subject_master (subject_code, subject_name)
      SELECT DISTINCT subject, subject FROM (
        SELECT subject FROM "${schema}".pal_program_subject
        UNION SELECT subject FROM "${schema}".pal_student_enrolment
        UNION SELECT subject FROM "${schema}".pal_assessment_fact
      ) used
      ON CONFLICT DO NOTHING;
      ALTER TABLE "${schema}".pal_program_subject
        ADD CONSTRAINT fk_pal_program_subject_master FOREIGN KEY (subject)
        REFERENCES "${schema}".pal_subject_master(subject_code);
      ALTER TABLE "${schema}".pal_student_enrolment
        ADD CONSTRAINT fk_pal_student_subject_master FOREIGN KEY (subject)
        REFERENCES "${schema}".pal_subject_master(subject_code);
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD CONSTRAINT fk_pal_assessment_subject_master FOREIGN KEY (subject)
        REFERENCES "${schema}".pal_subject_master(subject_code);
    `);
  }

  private getSchema(queryRunner: QueryRunner): string {
    const options = queryRunner.connection.options;
    if (options.type !== 'postgres') {
      throw new Error('PAL migrations require PostgreSQL');
    }
    return getDatabaseSchema(options.schema);
  }
}
