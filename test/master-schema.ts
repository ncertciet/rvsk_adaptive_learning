import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

export type MasterRow = { code: string; name: string };

/** Returns a unique schema name for an isolated copy of the shared masters. */
export function testMasterSchemaName(): string {
  return `masters_${randomUUID().replaceAll('-', '')}`;
}

/**
 * Creates an isolated copy of the shared master tables (rvsk_masters layout)
 * for an end-to-end test run. The real schema is owned outside this project.
 */
export async function createTestMasterSchema(
  source: DataSource,
  schema: string,
  mediums: MasterRow[],
  subjects: MasterRow[],
): Promise<void> {
  await source.query(`
    CREATE SCHEMA "${schema}";
    CREATE TABLE "${schema}".medium_master (
      medium_code varchar(255) PRIMARY KEY,
      medium_name varchar(255) NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE "${schema}".subject_master (
      subject_code varchar(255) PRIMARY KEY,
      subject_name varchar(255),
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  for (const row of mediums) {
    await source.query(
      `INSERT INTO "${schema}".medium_master (medium_code, medium_name) VALUES ($1, $2)`,
      [row.code, row.name],
    );
  }
  for (const row of subjects) {
    await source.query(
      `INSERT INTO "${schema}".subject_master (subject_code, subject_name) VALUES ($1, $2)`,
      [row.code, row.name],
    );
  }
}

export async function dropTestMasterSchema(
  source: DataSource,
  schema: string,
): Promise<void> {
  await source.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
}
