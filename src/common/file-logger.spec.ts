import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createApplicationLogger, FileLogger } from './file-logger';

describe('FileLogger', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'pal-logs-'));
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it('writes every level to app.log and only errors/fatal errors to error.log', () => {
    const logger = new FileLogger(directory);
    logger.log('server started', 'Bootstrap');
    logger.warn('request rejected', 'HttpExceptionFilter');
    logger.debug('debug details');
    logger.verbose('verbose details');
    logger.error('database failed', 'DatabaseError', 'Database');
    logger.fatal('startup failed', 'Bootstrap');
    logger.setLogLevels(['error']);

    const applicationLog = readFileSync(join(directory, 'app.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { level: string; message: string });
    const errorLog = readFileSync(join(directory, 'error.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { level: string; message: string });

    expect(applicationLog.map((entry) => entry.level)).toEqual([
      'log',
      'warn',
      'debug',
      'verbose',
      'error',
      'fatal',
    ]);
    expect(errorLog.map((entry) => entry.level)).toEqual(['error', 'fatal']);
    expect(errorLog[0].message).toBe('database failed');
  });

  it('serializes errors, objects, and circular log values safely', () => {
    const logger = new FileLogger(directory);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    logger.error(new Error('database issue'), { query: 'SELECT 1' }, circular);

    const entry = JSON.parse(
      readFileSync(join(directory, 'error.log'), 'utf8'),
    ) as {
      message: { name: string; message: string; stack?: string };
      details: [Record<string, string>, string];
    };
    expect(entry.message).toMatchObject({
      name: 'Error',
      message: 'database issue',
    });
    expect(entry.message.stack).toContain('Error: database issue');
    expect(entry.details).toEqual([
      { query: 'SELECT 1' },
      '[Unserializable log value]',
    ]);
  });

  it('does not create files when file logging is disabled', () => {
    expect(createApplicationLogger({ LOG_TO_FILE: 'false' })).toBeUndefined();
  });

  it('uses the logs directory by default for a blank configured path', () => {
    const originalDirectory = process.cwd();
    process.chdir(directory);
    try {
      const logger = createApplicationLogger({
        LOG_TO_FILE: 'true',
        LOG_DIR: '  ',
      });
      expect(logger).toBeDefined();
      expect(readFileSync(join(directory, 'logs', 'app.log'), 'utf8')).toBe('');
      expect(readFileSync(join(directory, 'logs', 'error.log'), 'utf8')).toBe(
        '',
      );
    } finally {
      process.chdir(originalDirectory);
    }
  });
});
