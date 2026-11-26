import { createDatabaseOptions } from './database-options';

describe('createDatabaseOptions', () => {
  it('keeps entities and migration history in the dedicated schema by default', () => {
    const options = createDatabaseOptions({});

    expect(options.schema).toBe('rvsk_adaptive_learning');
    expect(options.migrationsTableName).toBe('pal_migrations');
    expect(options.synchronize).toBe(false);
  });

  it('uses the configured dedicated schema', () => {
    expect(
      createDatabaseOptions({ DB_SCHEMA: 'rvsk_adaptive_learning_test' })
        .schema,
    ).toBe('rvsk_adaptive_learning_test');
  });

  it.each([
    'public',
    'PUBLIC',
    '',
    'invalid-schema',
    'schema"; DROP SCHEMA public;',
  ])('rejects unsafe schema configuration %s before connecting', (schema) => {
    expect(() => createDatabaseOptions({ DB_SCHEMA: schema })).toThrow(
      /DB_SCHEMA/,
    );
  });
});
