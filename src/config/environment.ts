import { ValidationError } from 'class-validator';
import { plainToInstance, Type } from 'class-transformer';
import {
  DEFAULT_DATABASE_SCHEMA,
  DEFAULT_MASTER_SCHEMA,
  getDatabaseSchema,
  getMasterSchema,
} from '../database/database-schema';
import {
  IsBooleanString,
  IsInt,
  IsNumberString,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Min,
  validateSync,
} from 'class-validator';

export const DEFAULT_API_PREFIX = 'api/v1';
export const DEFAULT_PGBOSS_SCHEMA = 'pgboss';
export const DEFAULT_SCHOOLS_PER_BATCH = 25;

class EnvironmentVariables {
  @IsOptional()
  @IsString()
  NODE_ENV = 'development';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  PORT = 3000;

  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/)
  API_PREFIX = DEFAULT_API_PREFIX;

  @IsOptional()
  @IsString()
  DB_HOST = 'localhost';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  DB_PORT = 5432;

  @IsOptional()
  @IsString()
  DB_DATABASE = 'rvsk_adaptive_learning';

  @IsString()
  @IsNotEmpty()
  DB_USERNAME: string;

  @IsString()
  DB_PASSWORD: string;

  @IsOptional()
  @IsString()
  DB_SCHEMA = DEFAULT_DATABASE_SCHEMA;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z_][a-z0-9_]{0,62}$/)
  PGBOSS_SCHEMA = DEFAULT_PGBOSS_SCHEMA;
  @IsOptional()
  @IsString()
  MASTER_SCHEMA = DEFAULT_MASTER_SCHEMA;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  SCHOOLS_PER_BATCH = DEFAULT_SCHOOLS_PER_BATCH;
  @IsOptional()
  @IsBooleanString()
  DB_SYNCHRONIZE = 'false';

  @IsOptional()
  @IsBooleanString()
  DB_LOGGING = 'false';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  DB_POOL_SIZE = 10;

  @IsOptional()
  @IsNumberString()
  ASSESSMENT_SCORE_MIN: string;

  @IsOptional()
  @IsNumberString()
  ASSESSMENT_SCORE_MAX: string;

  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false })
  AUTH_BASE_URL: string;

  @IsOptional()
  @IsBooleanString()
  AUTH_ENABLED = 'true';

  @IsOptional()
  @IsBooleanString()
  LOG_TO_FILE = 'false';

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  LOG_DIR = 'logs';
}

export function validateEnvironment(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const environment = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors: ValidationError[] = validateSync(environment, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    throw new Error(
      `Invalid environment configuration: ${errors
        .map((error) => Object.values(error.constraints ?? {}).join(', '))
        .join('; ')}`,
    );
  }

  if (environment.DB_SYNCHRONIZE !== 'false') {
    throw new Error('DB_SYNCHRONIZE must remain false');
  }

  if (environment.AUTH_ENABLED === 'false' && environment.NODE_ENV !== 'test') {
    throw new Error('AUTH_ENABLED can only be false when NODE_ENV is test');
  }
  if (environment.AUTH_ENABLED !== 'false' && !environment.AUTH_BASE_URL) {
    throw new Error('AUTH_BASE_URL is required when authentication is enabled');
  }

  getDatabaseSchema(environment.DB_SCHEMA);
  getMasterSchema(environment.MASTER_SCHEMA);

  const min = environment.ASSESSMENT_SCORE_MIN;
  const max = environment.ASSESSMENT_SCORE_MAX;
  if ((min && !max) || (!min && max)) {
    throw new Error(
      'ASSESSMENT_SCORE_MIN and ASSESSMENT_SCORE_MAX must be configured together',
    );
  }
  if (min && max) {
    const minScore = Number(min);
    const maxScore = Number(max);
    if (!Number.isFinite(minScore) || !Number.isFinite(maxScore)) {
      throw new Error('Assessment score range values must be finite numbers');
    }
    if (minScore > maxScore) {
      throw new Error(
        'ASSESSMENT_SCORE_MIN must not exceed ASSESSMENT_SCORE_MAX',
      );
    }
  }

  return config;
}
