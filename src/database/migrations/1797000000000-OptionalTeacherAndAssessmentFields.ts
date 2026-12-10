import { MigrationInterface, QueryRunner } from 'typeorm';
import { getDatabaseSchema } from '../database-schema';

/**
 * Makes these API fields optional, so their columns allow NULL:
 * - pal_teacher_enrolment: teacher_training_enrolled, teacher_training_trained
 * - pal_assessment_fact: pre_assessed_student_count,
 *   learning_improvement_percentage (post_assessed_student_count already
 *   allows NULL)
 * The teacher order rule (trained <= enrolled <= total) is rewritten so it
 * still applies to whichever values are present.
 */
export class OptionalTeacherAndAssessmentFields1797000000000 implements MigrationInterface {
  name = 'OptionalTeacherAndAssessmentFields1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_teacher_enrolment
        ALTER COLUMN teacher_training_enrolled DROP NOT NULL,
        ALTER COLUMN teacher_training_trained DROP NOT NULL,
        DROP CONSTRAINT IF EXISTS ck_pal_teacher_training_order;
      ALTER TABLE "${schema}".pal_teacher_enrolment
        ADD CONSTRAINT ck_pal_teacher_training_order CHECK (
          (teacher_training_enrolled IS NULL
            OR teacher_training_enrolled <= total_pal_enrolled_teachers)
          AND (teacher_training_trained IS NULL
            OR teacher_training_trained
              <= COALESCE(teacher_training_enrolled, total_pal_enrolled_teachers))
        );
      ALTER TABLE "${schema}".pal_assessment_fact
        ALTER COLUMN pre_assessed_student_count DROP NOT NULL,
        ALTER COLUMN learning_improvement_percentage DROP NOT NULL;
    `);
  }

  // Fails if any row has NULL in these columns; fill or delete those rows first.
  public async down(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    const [nulls] = await queryRunner.manager.query<
      Array<{ teachers: number; assessments: number }>
    >(`
      SELECT
        (SELECT count(*)::int FROM "${schema}".pal_teacher_enrolment
          WHERE teacher_training_enrolled IS NULL
             OR teacher_training_trained IS NULL) AS teachers,
        (SELECT count(*)::int FROM "${schema}".pal_assessment_fact
          WHERE pre_assessed_student_count IS NULL
             OR learning_improvement_percentage IS NULL) AS assessments
    `);
    if (nulls.teachers > 0 || nulls.assessments > 0) {
      throw new Error(
        `Cannot make the fields required again: ${nulls.teachers} teacher and ${nulls.assessments} assessment rows have empty values`,
      );
    }
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_assessment_fact
        ALTER COLUMN pre_assessed_student_count SET NOT NULL,
        ALTER COLUMN learning_improvement_percentage SET NOT NULL;
      ALTER TABLE "${schema}".pal_teacher_enrolment
        DROP CONSTRAINT ck_pal_teacher_training_order;
      ALTER TABLE "${schema}".pal_teacher_enrolment
        ALTER COLUMN teacher_training_enrolled SET NOT NULL,
        ALTER COLUMN teacher_training_trained SET NOT NULL,
        ADD CONSTRAINT ck_pal_teacher_training_order CHECK (
          teacher_training_trained <= teacher_training_enrolled
          AND teacher_training_enrolled <= total_pal_enrolled_teachers
        );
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
