import { MigrationInterface, QueryRunner } from 'typeorm';
import { getDatabaseSchema } from '../database-schema';

/**
 * Adds pal_platform_medium_master (1 = Mobile, 2 = Web, 3 = Both). The API
 * receives the code, and pal_program_master.pal_platform_medium stores the
 * name. Existing free-text values are converted to the closest name, and the
 * column then references the master.
 */
export class PlatformMediumMaster1797100000000 implements MigrationInterface {
  name = 'PlatformMediumMaster1797100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      CREATE TABLE "${schema}".pal_platform_medium_master (
        platform_medium_code smallint PRIMARY KEY,
        platform_medium_name varchar(50) NOT NULL UNIQUE
      );
      INSERT INTO "${schema}".pal_platform_medium_master
        (platform_medium_code, platform_medium_name)
      VALUES (1, 'Mobile'), (2, 'Web'), (3, 'Both');
      UPDATE "${schema}".pal_program_master
      SET pal_platform_medium = CASE
        WHEN pal_platform_medium ~* 'both'
          OR (pal_platform_medium ~* 'mobile' AND pal_platform_medium ~* 'web')
          THEN 'Both'
        WHEN pal_platform_medium ~* 'mobile' THEN 'Mobile'
        WHEN pal_platform_medium ~* 'web' THEN 'Web'
        ELSE pal_platform_medium
      END;
    `);
    const unmapped = await queryRunner.manager.query<
      Array<{ pal_platform_medium: string }>
    >(
      `SELECT DISTINCT pal_platform_medium
       FROM "${schema}".pal_program_master
       WHERE pal_platform_medium NOT IN ('Mobile', 'Web', 'Both')`,
    );
    if (unmapped.length > 0) {
      throw new Error(
        `Cannot map these pal_platform_medium values to Mobile, Web or Both: ${unmapped
          .map((row) => `"${row.pal_platform_medium}"`)
          .join(
            ', ',
          )}. Update those programmes first, then rerun the migration.`,
      );
    }
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_program_master
        ADD CONSTRAINT fk_pal_program_platform_medium
        FOREIGN KEY (pal_platform_medium)
        REFERENCES "${schema}".pal_platform_medium_master(platform_medium_name);
    `);
  }

  // The stored names (Mobile, Web, Both) stay as they are.
  public async down(queryRunner: QueryRunner): Promise<void> {
    const schema = this.getSchema(queryRunner);
    await queryRunner.query(`
      ALTER TABLE "${schema}".pal_program_master
        DROP CONSTRAINT IF EXISTS fk_pal_program_platform_medium;
      DROP TABLE IF EXISTS "${schema}".pal_platform_medium_master;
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
