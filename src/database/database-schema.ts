export const DEFAULT_DATABASE_SCHEMA = 'rvsk_adaptive_learning';
export const DEFAULT_MASTER_SCHEMA = 'rvsk_masters';
export function getDatabaseSchema(
  schema: string = DEFAULT_DATABASE_SCHEMA,
): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error('DB_SCHEMA must be a valid PostgreSQL schema identifier');
  }
  if (schema.toLowerCase() === 'public') {
    throw new Error('DB_SCHEMA must use a dedicated schema, not public');
  }
  return schema;
}
// Shared schema owned outside this project; holds medium_master and subject_master.
export function getMasterSchema(
  schema: string = DEFAULT_MASTER_SCHEMA,
): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error(
      'MASTER_SCHEMA must be a valid PostgreSQL schema identifier',
    );
  }
  return schema;
}
