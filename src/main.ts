import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { configureHttpApp } from './configure-http-app';
import { createApplicationLogger } from './common/file-logger';

async function bootstrap() {
  const logger = createApplicationLogger(process.env);
  if (logger) {
    Logger.overrideLogger(logger);
  }
  const app = await NestFactory.create(AppModule, { logger });
  configureHttpApp(app);
  const config = app.get(ConfigService);
  await app.listen(config.get<number>('PORT', 3000));
}

void bootstrap();
