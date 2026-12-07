import 'reflect-metadata';
import { validateEnvironment } from './environment';

describe('validateEnvironment', () => {
  const config = {
    DB_USERNAME: 'test-user',
    DB_PASSWORD: 'test-password',
    AUTH_BASE_URL: 'https://auth.example.test',
  };

  it('accepts numeric strings loaded from an environment file', () => {
    expect(() =>
      validateEnvironment({
        ...config,
        PORT: '3000',
        DB_PORT: '5432',
        DB_POOL_SIZE: '10',
      }),
    ).not.toThrow();
  });

  it('uses numeric defaults when the optional settings are absent', () => {
    expect(() => validateEnvironment(config)).not.toThrow();
  });

  it('accepts a configured API prefix', () => {
    expect(() =>
      validateEnvironment({ ...config, API_PREFIX: 'api/v2' }),
    ).not.toThrow();
  });

  it.each(['', '/', '/api/v1', 'api/v1/', 'api//v1', 'api v1'])(
    'rejects invalid API prefix %s',
    (prefix) => {
      expect(() =>
        validateEnvironment({ ...config, API_PREFIX: prefix }),
      ).toThrow(/API_PREFIX/);
    },
  );

  it('accepts file logging configuration', () => {
    expect(() =>
      validateEnvironment({
        ...config,
        LOG_TO_FILE: 'true',
        LOG_DIR: 'logs',
      }),
    ).not.toThrow();
  });

  it('rejects invalid file logging configuration', () => {
    expect(() =>
      validateEnvironment({ ...config, LOG_TO_FILE: 'yes' }),
    ).toThrow(/LOG_TO_FILE/);
    expect(() => validateEnvironment({ ...config, LOG_DIR: '' })).toThrow(
      /LOG_DIR/,
    );
  });

  it('rejects synchronize and authentication configuration that violates security rules', () => {
    expect(() =>
      validateEnvironment({ ...config, DB_SYNCHRONIZE: 'true' }),
    ).toThrow('DB_SYNCHRONIZE must remain false');
    expect(() =>
      validateEnvironment({
        DB_USERNAME: 'test-user',
        DB_PASSWORD: 'test-password',
        AUTH_ENABLED: 'false',
        NODE_ENV: 'development',
      }),
    ).toThrow('AUTH_ENABLED can only be false when NODE_ENV is test');
    expect(() =>
      validateEnvironment({
        DB_USERNAME: 'test-user',
        DB_PASSWORD: 'test-password',
      }),
    ).toThrow('AUTH_BASE_URL is required when authentication is enabled');
  });

  it('requires a valid assessment score range configured as a pair', () => {
    expect(() =>
      validateEnvironment({
        ...config,
        ASSESSMENT_SCORE_MIN: '0',
      }),
    ).toThrow(
      'ASSESSMENT_SCORE_MIN and ASSESSMENT_SCORE_MAX must be configured together',
    );
    expect(() =>
      validateEnvironment({
        ...config,
        ASSESSMENT_SCORE_MIN: '50',
        ASSESSMENT_SCORE_MAX: '40',
      }),
    ).toThrow('ASSESSMENT_SCORE_MIN must not exceed ASSESSMENT_SCORE_MAX');
  });

  it('accepts a dedicated database schema', () => {
    expect(() =>
      validateEnvironment({ ...config, DB_SCHEMA: 'rvsk_adaptive_learning' }),
    ).not.toThrow();
  });

  it.each(['public', 'PUBLIC', 'invalid-schema', ''])(
    'rejects an invalid or public schema %s at startup',
    (schema) => {
      expect(() =>
        validateEnvironment({ ...config, DB_SCHEMA: schema }),
      ).toThrow(/DB_SCHEMA/);
    },
  );

  it('accepts a configured shared master schema', () => {
    expect(() =>
      validateEnvironment({ ...config, MASTER_SCHEMA: 'rvsk_masters' }),
    ).not.toThrow();
  });

  it.each(['invalid-schema', 'masters;drop', ''])(
    'rejects an invalid master schema %s at startup',
    (schema) => {
      expect(() =>
        validateEnvironment({ ...config, MASTER_SCHEMA: schema }),
      ).toThrow(/MASTER_SCHEMA/);
    },
  );

  it('accepts a configured number of schools per batch', () => {
    expect(() =>
      validateEnvironment({ ...config, SCHOOLS_PER_BATCH: '50' }),
    ).not.toThrow();
  });

  it.each(['PORT', 'DB_PORT', 'DB_POOL_SIZE', 'SCHOOLS_PER_BATCH'])(
    'rejects invalid values for %s',
    (key) => {
      for (const value of ['not-a-number', '0', '-1', '1.5', '']) {
        expect(() => validateEnvironment({ ...config, [key]: value })).toThrow(
          new RegExp(key),
        );
      }
    },
  );
});
