import {
  BadRequestException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json } from 'express';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { flattenValidationErrors } from './common/request-validation';
import { DEFAULT_API_PREFIX } from './config/environment';

export function configureHttpApp(
  app: INestApplication,
  apiPrefix = DEFAULT_API_PREFIX,
): void {
  const ingestionJsonParser = json({ limit: '200mb' });
  app.use(`/${apiPrefix}/pal/enrolment`, ingestionJsonParser);
  app.use(`/${apiPrefix}/pal/assessment`, ingestionJsonParser);
  app.use(json());
  app.setGlobalPrefix(apiPrefix);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new BadRequestException({
          message: 'Validation failed',
          errors: flattenValidationErrors(errors),
        }),
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('RVSK Adaptive Learning API')
    .setDescription('Synchronous PAL programme, enrolment and assessment APIs')
    .setVersion('1.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'bearer',
    )
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api-docs', app, document);
}
