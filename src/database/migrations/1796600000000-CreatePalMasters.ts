import { MigrationInterface, QueryRunner } from 'typeorm';
import { getDatabaseSchema } from '../database-schema';

export class CreatePalMasters1796600000000 implements MigrationInterface {
  name = 'CreatePalMasters1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      CREATE TABLE "${schema}".pal_medium_master (
        medium_code varchar(100) PRIMARY KEY,
        medium_name varchar(100) NOT NULL UNIQUE
      );
      CREATE TABLE "${schema}".pal_subject_master (
        subject_code varchar(100) PRIMARY KEY,
        subject_name varchar(100) NOT NULL UNIQUE
      );
      CREATE TABLE "${schema}".pal_enrolment_reference (
        submission_reference varchar(100) PRIMARY KEY,
        pal_program_id varchar(30) NOT NULL
          REFERENCES "${schema}".pal_program_master(pal_program_id)
      );
      INSERT INTO "${schema}".pal_enrolment_reference (submission_reference, pal_program_id)
      SELECT submission_reference, pal_program_id
      FROM "${schema}".pal_enrolment_submission;

      INSERT INTO "${schema}".pal_medium_master (medium_code, medium_name)
      SELECT 'LEGACY-M-' || md5(medium_name), medium_name
      FROM (
        SELECT DISTINCT unnest(pal_medium_of_instructions) AS medium_name
        FROM "${schema}".pal_program_master
      ) mediums;

      INSERT INTO "${schema}".pal_subject_master (subject_code, subject_name)
      SELECT 'LEGACY-S-' || md5(subject_name), subject_name
      FROM (
        SELECT subject AS subject_name FROM "${schema}".pal_program_subject
        UNION SELECT subject FROM "${schema}".pal_student_enrolment
        UNION SELECT subject FROM "${schema}".pal_assessment_fact
      ) subjects;

      ALTER TABLE "${schema}".pal_program_subject DROP CONSTRAINT uq_pal_program_subject;
      ALTER TABLE "${schema}".pal_student_enrolment DROP CONSTRAINT uq_pal_student_program_fact;
      ALTER TABLE "${schema}".pal_assessment_fact DROP CONSTRAINT uq_pal_assessment_program_fact;

      UPDATE "${schema}".pal_program_master p
      SET pal_medium_of_instructions = ARRAY(
        SELECT m.medium_code
        FROM unnest(p.pal_medium_of_instructions) WITH ORDINALITY AS value(name, position)
        JOIN "${schema}".pal_medium_master m ON m.medium_name = value.name
        ORDER BY value.position
      );
      UPDATE "${schema}".pal_program_subject p SET subject = s.subject_code
      FROM "${schema}".pal_subject_master s WHERE p.subject = s.subject_name;
      UPDATE "${schema}".pal_student_enrolment p SET subject = s.subject_code
      FROM "${schema}".pal_subject_master s WHERE p.subject = s.subject_name;
      UPDATE "${schema}".pal_assessment_fact p SET subject = s.subject_code
      FROM "${schema}".pal_subject_master s WHERE p.subject = s.subject_name;

      ALTER TABLE "${schema}".pal_program_subject
        ADD CONSTRAINT uq_pal_program_subject UNIQUE (pal_program_id, subject),
        ADD CONSTRAINT fk_pal_program_subject_master FOREIGN KEY (subject)
          REFERENCES "${schema}".pal_subject_master(subject_code);
      ALTER TABLE "${schema}".pal_student_enrolment
        ADD CONSTRAINT uq_pal_student_program_fact UNIQUE (pal_program_id, udise_code, grade, subject, gender),
        ADD CONSTRAINT fk_pal_student_subject_master FOREIGN KEY (subject)
          REFERENCES "${schema}".pal_subject_master(subject_code);
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD CONSTRAINT uq_pal_assessment_program_fact UNIQUE (pal_program_id, udise_code, grade, subject, gender),
        ADD CONSTRAINT fk_pal_assessment_subject_master FOREIGN KEY (subject)
          REFERENCES "${schema}".pal_subject_master(subject_code);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_program_subject DROP CONSTRAINT fk_pal_program_subject_master;
      ALTER TABLE "${schema}".pal_student_enrolment DROP CONSTRAINT fk_pal_student_subject_master;
      ALTER TABLE "${schema}".pal_assessment_fact DROP CONSTRAINT fk_pal_assessment_subject_master;
      ALTER TABLE "${schema}".pal_program_subject DROP CONSTRAINT uq_pal_program_subject;
      ALTER TABLE "${schema}".pal_student_enrolment DROP CONSTRAINT uq_pal_student_program_fact;
      ALTER TABLE "${schema}".pal_assessment_fact DROP CONSTRAINT uq_pal_assessment_program_fact;
      UPDATE "${schema}".pal_program_master p
      SET pal_medium_of_instructions = ARRAY(
        SELECT m.medium_name
        FROM unnest(p.pal_medium_of_instructions) WITH ORDINALITY AS value(code, position)
        JOIN "${schema}".pal_medium_master m ON m.medium_code = value.code
        ORDER BY value.position
      );
      UPDATE "${schema}".pal_program_subject p SET subject = s.subject_name
      FROM "${schema}".pal_subject_master s WHERE p.subject = s.subject_code;
      UPDATE "${schema}".pal_student_enrolment p SET subject = s.subject_name
      FROM "${schema}".pal_subject_master s WHERE p.subject = s.subject_code;
      UPDATE "${schema}".pal_assessment_fact p SET subject = s.subject_name
      FROM "${schema}".pal_subject_master s WHERE p.subject = s.subject_code;
      ALTER TABLE "${schema}".pal_program_subject
        ADD CONSTRAINT uq_pal_program_subject UNIQUE (pal_program_id, subject);
      ALTER TABLE "${schema}".pal_student_enrolment
        ADD CONSTRAINT uq_pal_student_program_fact UNIQUE (pal_program_id, udise_code, grade, subject, gender);
      ALTER TABLE "${schema}".pal_assessment_fact
        ADD CONSTRAINT uq_pal_assessment_program_fact UNIQUE (pal_program_id, udise_code, grade, subject, gender);
      DROP TABLE "${schema}".pal_subject_master;
      DROP TABLE "${schema}".pal_medium_master;
      DROP TABLE "${schema}".pal_enrolment_reference;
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
