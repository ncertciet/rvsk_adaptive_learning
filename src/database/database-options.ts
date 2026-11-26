import { DataSourceOptions } from 'typeorm';
import { PAL_ENTITIES } from './entities';
import { getDatabaseSchema } from './database-schema';

export function createDatabaseOptions(
  env: NodeJS.ProcessEnv,
): Extract<DataSourceOptions, { type: 'postgres' }> {
  return {
    type: 'postgres',
    host: env.DB_HOST ?? 'localhost',
    port: Number(env.DB_PORT ?? 5432),
    database: env.DB_DATABASE ?? 'rvsk_adaptive_learning',
    username: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    schema: getDatabaseSchema(env.DB_SCHEMA),
    entities: PAL_ENTITIES,
    migrations: [__dirname + '/migrations/*{.ts,.js}'],
    migrationsTableName: 'pal_migrations',
    synchronize: false,
    logging: env.DB_LOGGING === 'true',
    extra: { max: Number(env.DB_POOL_SIZE ?? 10) },
  };
}
