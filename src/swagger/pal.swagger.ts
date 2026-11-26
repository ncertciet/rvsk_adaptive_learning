import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CreateAssessmentDto } from '../pal-assessment/dto/create-assessment.dto';
import { CreateEnrolmentDto } from '../pal-enrolment/dto/create-enrolment.dto';
import { RegisterProgramDto } from '../pal-framework/dto/register-program.dto';

function errorExample(message: string, field = 'request', detail = message) {
  return {
    example: {
      status: 'error',
      message,
      errors: [{ field, message: detail }],
    },
  };
}

function protectedController(tag: string) {
  return applyDecorators(ApiTags(tag), ApiBearerAuth('bearer'));
}

export const ApiPalProgrammes = () => protectedController('PAL programmes');
export const ApiPalEnrolment = () => protectedController('PAL enrolment');
export const ApiPalAssessment = () => protectedController('PAL assessment');

function protectedEndpointResponses() {
  return applyDecorators(
    ApiUnauthorizedResponse({ description: 'Missing or invalid Bearer token' }),
    ApiForbiddenResponse({
      description:
        'Request state_code does not match the authenticated user state',
      schema: errorExample(
        'state_code must match the authenticated user state',
        'state_code',
      ),
    }),
    ApiInternalServerErrorResponse({ description: 'Unexpected server error' }),
  );
}

export function ApiRegisterPalProgramme() {
  return applyDecorators(
    protectedEndpointResponses(),
    ApiOperation({ summary: 'Register a PAL programme' }),
    ApiBody({
      type: RegisterProgramDto,
      examples: {
        registration: {
          value: {
            state_code: '07',
            pal_program_name: 'Foundational Learning Programme',
            academic_year: '2026-27',
            pal_application_name: 'Learning App',
            pal_platform_medium: 'Mobile Application',
            pal_medium_of_instructions: ['Hindi', 'English'],
            integration_mechanism: 'API',
            technical_architecture:
              'Cloud-based application with REST API integration',
            grades_covered: ['2', '3'],
            pal_subjects_covered: ['Mathematics', 'English'],
            teacher_dashboard_availability: true,
          },
        },
      },
    }),
    ApiCreatedResponse({
      schema: {
        example: {
          status: 'success',
          pal_program_id: 'PAL2026-001',
          message: 'PAL programme registered successfully',
        },
      },
    }),
    ApiBadRequestResponse({
      description: 'Invalid request or business rule',
      schema: errorExample(
        'Validation failed',
        'academic_year',
        'Academic year is inactive',
      ),
    }),
    ApiNotFoundResponse({
      description: 'Academic year not found',
      schema: errorExample('Academic year does not exist'),
    }),
    ApiConflictResponse({
      description: 'Programme already exists',
      schema: errorExample('Programme already exists'),
    }),
  );
}

export function ApiIngestPalEnrolment() {
  return applyDecorators(
    protectedEndpointResponses(),
    ApiOperation({
      summary: 'Insert or update student and teacher enrolment data',
      description:
        'Teachers match by programme and school; students match by programme, school, grade, subject, and gender. Counts are replaced, omitted rows are retained, and new keys are inserted. A reference can be reused for the same programme, but not another programme. Returns HTTP 201 for both inserts and updates.',
    }),
    ApiBody({
      type: CreateEnrolmentDto,
      examples: {
        ingestion: {
          value: {
            pal_program_id: 'PAL2026-001',
            state_code: '07',
            submission_reference: 'ENR-2026-0001',
            schools: [
              {
                udise_code: '07010100101',
                teacher_enrolment: {
                  total_pal_enrolled_teachers: 25,
                  teacher_training_enrolled: 20,
                  teacher_training_trained: 18,
                },
                student_enrolment: [
                  {
                    grade: '2',
                    subjects: [
                      {
                        subject: 'Mathematics',
                        gender_wise: [
                          { gender: 'Male', student_count: 30 },
                          { gender: 'Female', student_count: 28 },
                          { gender: 'Other', student_count: 2 },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    }),
    ApiCreatedResponse({
      schema: {
        example: {
          status: 'success',
          message: 'Student and teacher enrolment data ingested successfully',
          data: {
            pal_program_id: 'PAL2026-001',
            submission_reference: 'ENR-2026-0001',
            total_schools_received: 1,
            total_teacher_records_inserted: 1,
            total_teacher_records_updated: 0,
            total_student_records_inserted: 3,
            total_student_records_updated: 0,
          },
        },
      },
    }),
    ApiBadRequestResponse({
      description: 'Invalid request or business rule',
      schema: errorExample(
        'Validation failed',
        'state_code',
        'State code does not match',
      ),
    }),
    ApiNotFoundResponse({
      description: 'PAL programme not found',
      schema: errorExample('PAL programme does not exist'),
    }),
    ApiConflictResponse({
      description: 'Submission reference belongs to another programme',
      schema: errorExample(
        'submission_reference belongs to another PAL programme',
      ),
    }),
  );
}

export function ApiIngestPalAssessment() {
  return applyDecorators(
    protectedEndpointResponses(),
    ApiOperation({
      summary: 'Ingest student assessment data',
      description:
        'Matching programme/school/grade/subject/gender facts are updated in place. No submission_reference is accepted or returned. pre_assessment_score, post_assessment_score, time_usage_minutes, pre_assessment_date, and post_assessment_date may be omitted, null, or blank strings (including whitespace). Empty values are stored as NULL and clear existing values on matching records. Supplied values remain validated; date order is checked when both dates are present.',
    }),
    ApiBody({
      type: CreateAssessmentDto,
      examples: {
        ingestion: {
          value: {
            pal_program_id: 'PAL2026-001',
            state_code: '07',
            schools: [
              {
                udise_code: '07010100101',
                grades: [
                  {
                    grade: '2',
                    subjects: [
                      {
                        subject: 'Mathematics',
                        gender_assessment: [
                          {
                            gender: 'Male',
                            assessed_student_count: 30,
                            pre_assessment_score: 42.5,
                            post_assessment_score: 68.75,
                            learning_improvement_percentage: 61.76,
                            time_usage_minutes: 120,
                            pre_assessment_date: '2026-07-10',
                            post_assessment_date: '2026-10-10',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    }),
    ApiCreatedResponse({
      schema: {
        example: {
          status: 'success',
          message: 'Student assessment data ingested successfully',
          data: {
            pal_program_id: 'PAL2026-001',
            total_schools_received: 1,
            total_assessment_records_inserted: 1,
            total_assessment_records_updated: 0,
          },
        },
      },
    }),
    ApiBadRequestResponse({
      description: 'Invalid request or business rule',
      schema: errorExample(
        'Validation failed',
        'schools[0].grades[0].grade',
        'Grade is not covered by the PAL programme',
      ),
    }),
    ApiNotFoundResponse({
      description: 'PAL programme not found',
      schema: errorExample('PAL programme does not exist'),
    }),
  );
}
