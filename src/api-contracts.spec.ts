import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterProgramDto } from './pal-framework/dto/register-program.dto';
import {
  CreateEnrolmentDto,
  GenderCountDto,
  TeacherEnrolmentDto,
} from './pal-enrolment/dto/create-enrolment.dto';
import {
  CreateAssessmentDto,
  GenderAssessmentDto,
} from './pal-assessment/dto/create-assessment.dto';

const validProgramme = {
  state_code: '07',
  pal_program_name: 'Foundational Learning Programme',
  academic_year: '2026-27',
  pal_application_name: 'Learning App',
  pal_platform_medium: 1,
  pal_medium_of_instructions: ['HIN'],
  integration_mechanism: 'API',
  technical_architecture: 'Cloud-based REST API',
  grades_covered: ['2'],
  pal_subjects_covered: ['MATH'],
  teacher_dashboard_availability: true,
};

describe('PAL API request contracts', () => {
  it('accepts the exact programme registration shape and rejects unknown fields', async () => {
    const body = {
      state_code: '07',
      pal_program_name: 'Foundational Learning Programme',
      academic_year: '2026-27',
      pal_application_name: 'Learning App',
      pal_platform_medium: 1,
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
                    { gender: 'Transgender', student_count: 2 },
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

  it.each([undefined, null, '', ' '])(
    'accepts teacher training counts left out or empty: %p',
    async (empty) => {
      const dto = plainToInstance(TeacherEnrolmentDto, {
        total_pal_enrolled_teachers: 25,
        teacher_training_enrolled: empty,
        teacher_training_trained: empty,
      });
      expect(await validate(dto)).toHaveLength(0);
      const expected = empty === undefined ? undefined : null;
      expect(dto.teacher_training_enrolled).toBe(expected);
      expect(dto.teacher_training_trained).toBe(expected);
    },
  );

  it('still requires total_pal_enrolled_teachers and rejects invalid training counts', async () => {
    const missingTotal = await validate(
      plainToInstance(TeacherEnrolmentDto, {}),
    );
    expect(missingTotal.map((error) => error.property)).toEqual([
      'total_pal_enrolled_teachers',
    ]);
    for (const [field, value] of [
      ['teacher_training_enrolled', -1],
      ['teacher_training_trained', 1.5],
      ['teacher_training_trained', '5'],
    ] as const) {
      const errors = await validate(
        plainToInstance(TeacherEnrolmentDto, {
          total_pal_enrolled_teachers: 25,
          [field]: value,
        }),
      );
      expect(errors.map((error) => error.property)).toEqual([field]);
    }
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
                      pre_assessed_student_count: 30,
                      post_assessed_student_count: 31,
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
        pre_assessed_student_count: empty,
        post_assessed_student_count: empty,
        learning_improvement_percentage: empty,
        pre_assessment_score: empty,
        post_assessment_score: empty,
        time_usage_minutes: 120,
        pre_assessment_date: empty,
        post_assessment_date: empty,
      });
      expect(await validate(dto)).toHaveLength(0);
      const expected = empty === undefined ? undefined : null;
      expect(dto.pre_assessed_student_count).toBe(expected);
      expect(dto.post_assessed_student_count).toBe(expected);
      expect(dto.learning_improvement_percentage).toBe(expected);
      expect(dto.pre_assessment_score).toBe(expected);
      expect(dto.post_assessment_score).toBe(expected);
      expect(dto.time_usage_minutes).toBe(120);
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
      pre_assessed_student_count: 1,
      post_assessed_student_count: 2,
      learning_improvement_percentage: 0,
      time_usage_minutes: 30,
      [field]: value,
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toContain(field);
  });

  it('requires only gender and time_usage_minutes in gender_assessment', async () => {
    const errors = await validate(plainToInstance(GenderAssessmentDto, {}));
    expect(errors.map((error) => error.property).sort()).toEqual([
      'gender',
      'time_usage_minutes',
    ]);
    await expect(
      validate(
        plainToInstance(GenderAssessmentDto, {
          gender: 'Female',
          time_usage_minutes: 0,
        }),
      ),
    ).resolves.toHaveLength(0);
  });

  it.each([undefined, null, '', ' '])(
    'rejects time_usage_minutes when it is missing or empty: %p',
    async (value) => {
      const errors = await validate(
        plainToInstance(GenderAssessmentDto, {
          gender: 'Male',
          time_usage_minutes: value,
        }),
      );
      expect(errors.map((error) => error.property)).toEqual([
        'time_usage_minutes',
      ]);
    },
  );

  it.each([1, 2, 3, '1', ' 2 ', '3'])(
    'accepts platform medium %p and converts it to a number',
    async (value) => {
      const dto = plainToInstance(RegisterProgramDto, {
        ...validProgramme,
        pal_platform_medium: value,
      });
      expect(await validate(dto)).toHaveLength(0);
      expect(dto.pal_platform_medium).toBe(Number(String(value).trim()));
    },
  );

  it.each([
    0,
    4,
    -1,
    1.5,
    '',
    'Mobile',
    'Web',
    'Both',
    '12',
    true,
    [],
    null,
    undefined,
  ])('rejects platform medium %p', async (value) => {
    const errors = await validate(
      plainToInstance(RegisterProgramDto, {
        ...validProgramme,
        pal_platform_medium: value,
      }),
    );
    expect(errors.map((error) => error.property)).toEqual([
      'pal_platform_medium',
    ]);
  });
  it.each(['Male', 'Female', 'Transgender', ' Transgender '])(
    'accepts the gender %p in enrolment and assessment',
    async (gender) => {
      expect(
        await validate(
          plainToInstance(GenderCountDto, { gender, student_count: 1 }),
        ),
      ).toHaveLength(0);
      expect(
        await validate(
          plainToInstance(GenderAssessmentDto, {
            gender,
            pre_assessed_student_count: 1,
            post_assessed_student_count: 2,
            learning_improvement_percentage: 0,
            time_usage_minutes: 30,
          }),
        ),
      ).toHaveLength(0);
    },
  );

  it.each(['Other', 'Others', 'transgender', 'TG', 'M', ''])(
    'rejects the gender %p in enrolment and assessment',
    async (gender) => {
      const enrolment = await validate(
        plainToInstance(GenderCountDto, { gender, student_count: 1 }),
      );
      const assessment = await validate(
        plainToInstance(GenderAssessmentDto, {
          gender,
          pre_assessed_student_count: 1,
          post_assessed_student_count: 2,
          learning_improvement_percentage: 0,
          time_usage_minutes: 30,
        }),
      );
      for (const errors of [enrolment, assessment]) {
        expect(errors.map((error) => error.property)).toEqual(['gender']);
        expect(Object.values(errors[0].constraints ?? {})).toContain(
          'gender must be one of Male, Female or Transgender',
        );
      }
    },
  );
  it.each([
    ['pre_assessed_student_count', -1],
    ['post_assessed_student_count', -1],
    ['pre_assessed_student_count', 1.5],
    ['post_assessed_student_count', '10'],
    ['learning_improvement_percentage', '61.76'],
    ['learning_improvement_percentage', Number.NaN],
  ])('rejects %s = %p in gender_assessment', async (field, value) => {
    const dto = plainToInstance(GenderAssessmentDto, {
      gender: 'Male',
      pre_assessed_student_count: 10,
      post_assessed_student_count: 9,
      learning_improvement_percentage: 0,
      time_usage_minutes: 30,
      [field]: value,
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual([field]);
  });

  it('rejects the removed assessed_student_count field', async () => {
    const errors = await validate(
      plainToInstance(GenderAssessmentDto, {
        gender: 'Male',
        assessed_student_count: 10,
        pre_assessed_student_count: 10,
        post_assessed_student_count: 9,
        learning_improvement_percentage: 0,
        time_usage_minutes: 30,
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors.map((error) => error.property)).toEqual([
      'assessed_student_count',
    ]);
  });
});
