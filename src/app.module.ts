import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { validateEnvironment } from './config/environment';
import { createDatabaseOptions } from './database/database-options';
import { HealthModule } from './health/health.module';
import { IngestionModule } from './ingestion/ingestion.module';
import { PalAssessmentModule } from './pal-assessment/pal-assessment.module';
import { PalEnrolmentModule } from './pal-enrolment/pal-enrolment.module';
import { PalFrameworkModule } from './pal-framework/pal-framework.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnvironment,
    }),
    TypeOrmModule.forRootAsync({
      useFactory: () => createDatabaseOptions(process.env),
    }),
    AuthModule,
    HealthModule,
    IngestionModule,
    PalFrameworkModule,
    PalEnrolmentModule,
    PalAssessmentModule,
  ],
})
export class AppModule {}
