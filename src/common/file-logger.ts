import { ConsoleLogger, LogLevel, LoggerService } from '@nestjs/common';
import { appendFileSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';

type FileLogLevel = 'log' | 'error' | 'warn' | 'debug' | 'verbose' | 'fatal';

export class FileLogger implements LoggerService {
  private readonly consoleLogger = new ConsoleLogger();
  private readonly appLogPath: string;
  private readonly errorLogPath: string;

  constructor(logDirectory: string) {
    const directory = resolve(logDirectory);
    mkdirSync(directory, { recursive: true });
    this.appLogPath = join(directory, 'app.log');
    this.errorLogPath = join(directory, 'error.log');
    appendFileSync(this.appLogPath, '');
    appendFileSync(this.errorLogPath, '');
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('log', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('verbose', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', message, optionalParams);
  }

  setLogLevels(levels: LogLevel[]): void {
    this.consoleLogger.setLogLevels(levels);
  }

  private write(
    level: FileLogLevel,
    message: unknown,
    optionalParams: unknown[],
  ): void {
    this.consoleLogger[level](message, ...optionalParams);
    const line = `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      message: this.serialize(message),
      details: optionalParams.map((value) => this.serialize(value)),
    })}\n`;
    appendFileSync(this.appLogPath, line);
    if (level === 'error' || level === 'fatal') {
      appendFileSync(this.errorLogPath, line);
    }
  }

  private serialize(value: unknown): unknown {
    if (value instanceof Error) {
      return { name: value.name, message: value.message, stack: value.stack };
    }
    if (value === null || typeof value !== 'object') {
      return value;
    }
    try {
      return JSON.parse(JSON.stringify(value)) as unknown;
    } catch {
      return '[Unserializable log value]';
    }
  }
}

export function createApplicationLogger(
  env: NodeJS.ProcessEnv,
): LoggerService | undefined {
  if (env.LOG_TO_FILE !== 'true') {
    return undefined;
  }
  return new FileLogger(env.LOG_DIR?.trim() || 'logs');
}
