import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterProgramDto } from './pal-framework/dto/register-program.dto';
import { CreateEnrolmentDto } from './pal-enrolment/dto/create-enrolment.dto';
import {
  CreateAssessmentDto,
  GenderAssessmentDto,
} from './pal-assessment/dto/create-assessment.dto';

describe('PAL API request contracts', () => {
  it('accepts the exact programme registration shape and rejects unknown fields', async () => {
    const body = {
      state_code: '07',
      pal_program_name: 'Foundational Learning Programme',
      academic_year: '2026-27',
      pal_application_name: 'Learning App',
      pal_platform_medium: 'Mobile Application',
      pal_medium_of_instructions: ['Hindi', 'English'],
      integration_mechanism: 'API',
      technical_architecture: 'Cloud-based REST API',
      grades_covered: ['2', '3'],
      pal_subjects_covered: ['Mathematics', 'English'],
      teacher_dashboard_availability: true,
    };

    await expect(
      validate(plainToInstance(RegisterProgramDto, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).resolves.toHaveLength(0);
    await expect(
      validate(
        plainToInstance(RegisterProgramDto, { ...body, pal_program_id: 'P1' }),
        { whitelist: true, forbidNonWhitelisted: true },
      ),
    ).resolves.not.toHaveLength(0);
  });

  it('validates nested enrolment counts and gender records', async () => {
    const body = {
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
    };

    await expect(
      validate(plainToInstance(CreateEnrolmentDto, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).resolves.toHaveLength(0);

    const invalid = structuredClone(body);
    invalid.schools[0].student_enrolment[0].subjects[0].gender_wise[0].student_count =
      -1;
    await expect(
      validate(plainToInstance(CreateEnrolmentDto, invalid)),
    ).resolves.not.toHaveLength(0);
  });

  it('requires numeric assessment facts and date-only assessment dates', async () => {
    const body = {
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
    };

    await expect(
      validate(plainToInstance(CreateAssessmentDto, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).resolves.toHaveLength(0);

    const obsoleteReference = await validate(
      plainToInstance(CreateAssessmentDto, {
        ...body,
        submission_reference: 'ASM-OBSOLETE',
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(obsoleteReference.map((error) => error.property)).toEqual([
      'submission_reference',
    ]);

    const invalid = structuredClone(body);
    invalid.schools[0].grades[0].subjects[0].gender_assessment[0].pre_assessment_score =
      Number.NaN;
    await expect(
      validate(plainToInstance(CreateAssessmentDto, invalid)),
    ).resolves.not.toHaveLength(0);
  });

  it.each([undefined, null, '', ' \t '])(
    'accepts empty optional assessment values: %p',
    async (empty) => {
      const dto = plainToInstance(GenderAssessmentDto, {
        gender: 'Male',
        assessed_student_count: 1,
        learning_improvement_percentage: 0,
        pre_assessment_score: empty,
        post_assessment_score: empty,
        time_usage_minutes: empty,
        pre_assessment_date: empty,
        post_assessment_date: empty,
      });
      expect(await validate(dto)).toHaveLength(0);
      const expected = empty === undefined ? undefined : null;
      expect(dto.pre_assessment_score).toBe(expected);
      expect(dto.post_assessment_score).toBe(expected);
      expect(dto.time_usage_minutes).toBe(expected);
      expect(dto.pre_assessment_date).toBe(expected);
      expect(dto.post_assessment_date).toBe(expected);
    },
  );

  it.each([
    ['pre_assessment_score', '42'],
    ['post_assessment_score', false],
    ['pre_assessment_score', Number.NaN],
    ['post_assessment_score', Number.POSITIVE_INFINITY],
    ['time_usage_minutes', -1],
    ['time_usage_minutes', 1.5],
    ['time_usage_minutes', '20'],
    ['pre_assessment_date', '2026-02-30'],
    ['post_assessment_date', '2026-10-10T00:00:00Z'],
  ])('still rejects invalid %s: %p', async (field, value) => {
    const dto = plainToInstance(GenderAssessmentDto, {
      gender: 'Male',
      assessed_student_count: 1,
      learning_improvement_percentage: 0,
      [field]: value,
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toContain(field);
  });

  it('still requires the other assessment fields when optional fields are empty', async () => {
    const errors = await validate(plainToInstance(GenderAssessmentDto, {}));
    expect(errors.map((error) => error.property).sort()).toEqual([
      'assessed_student_count',
      'gender',
      'learning_improvement_percentage',
    ]);
  });
});
