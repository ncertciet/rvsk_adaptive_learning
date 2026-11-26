export const DEFAULT_DATABASE_SCHEMA = 'rvsk_adaptive_learning';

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
