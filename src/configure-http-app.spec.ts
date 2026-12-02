import {
  BadRequestException,
  INestApplication,
  PipeTransform,
  ValidationPipe,
} from '@nestjs/common';
import { OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { configureHttpApp } from './configure-http-app';
import { CreateAssessmentDto } from './pal-assessment/dto/create-assessment.dto';

describe('configureHttpApp', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('configures validation and publishes the Swagger document', async () => {
    const app = {
      use: jest.fn(),
      setGlobalPrefix: jest.fn(),
      useGlobalPipes: jest.fn((...pipes: PipeTransform[]) => {
        registeredPipes.push(...pipes);
      }),
      useGlobalFilters: jest.fn(),
    };
    const registeredPipes: unknown[] = [];
    const createDocument = jest
      .spyOn(SwaggerModule, 'createDocument')
      .mockReturnValue({} as OpenAPIObject);
    const setup = jest.spyOn(SwaggerModule, 'setup').mockImplementation();

    configureHttpApp(app as unknown as INestApplication);

    expect(app.setGlobalPrefix).toHaveBeenCalledWith('api/v1');
    expect(app.useGlobalFilters).toHaveBeenCalledTimes(1);
    expect(createDocument).toHaveBeenCalledWith(app, expect.any(Object));
    expect(setup).toHaveBeenCalledWith('api-docs', app, {});

    const pipe = registeredPipes.find(
      (candidate): candidate is ValidationPipe =>
        candidate instanceof ValidationPipe,
    );
    if (!pipe) {
      throw new Error('Global validation pipe was not configured');
    }
    await expect(
      pipe.transform({}, { type: 'body', metatype: CreateAssessmentDto }),
    ).rejects.toThrow(BadRequestException);
  });
});
