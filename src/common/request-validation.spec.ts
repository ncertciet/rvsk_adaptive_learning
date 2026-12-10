import { flattenValidationErrors } from './request-validation';

describe('flattenValidationErrors', () => {
  it('flattens nested fields and all constraint messages to dotted paths', () => {
    const errors = [
      {
        property: 'schools',
        constraints: { isArray: 'must be an array' },
        children: [
          {
            property: '0',
            children: [
              {
                property: 'udise_code',
                constraints: {
                  matches: 'must match format',
                  isString: 'must be a string',
                },
              },
            ],
          },
        ],
      },
    ];

    expect(flattenValidationErrors(errors)).toEqual([
      { field: 'schools', message: 'must be an array' },
      { field: 'schools.0.udise_code', message: 'must match format' },
      { field: 'schools.0.udise_code', message: 'must be a string' },
    ]);
  });

  it('returns an empty list for valid input and handles child-only errors', () => {
    expect(flattenValidationErrors([])).toEqual([]);
    expect(
      flattenValidationErrors([
        {
          property: 'schools',
          children: [
            { property: '0', constraints: { defined: 'is required' } },
          ],
        },
      ]),
    ).toEqual([{ field: 'schools.0', message: 'is required' }]);
  });
  it.each([undefined, null, '', '  '])(
    'reports a missing required field (%p) once as mandatory',
    (value) => {
      expect(
        flattenValidationErrors([
          {
            property: 'teacher_enrolment',
            children: [
              {
                property: 'total_pal_enrolled_teachers',
                value,
                constraints: {
                  isInt: 'must be an integer number',
                  min: 'must not be less than 0',
                  max: 'must not be greater than 2147483647',
                },
              },
            ],
          },
        ]),
      ).toEqual([
        {
          field: 'teacher_enrolment.total_pal_enrolled_teachers',
          message: 'total_pal_enrolled_teachers is mandatory',
        },
      ]);
    },
  );

  it('keeps the specific messages for supplied but invalid values and unknown fields', () => {
    expect(
      flattenValidationErrors([
        {
          property: 'student_count',
          value: -1,
          constraints: { min: 'student_count must not be less than 0' },
        },
        {
          property: 'assessed_student_count',
          value: undefined,
          constraints: {
            whitelistValidation:
              'property assessed_student_count should not exist',
          },
        },
      ]),
    ).toEqual([
      {
        field: 'student_count',
        message: 'student_count must not be less than 0',
      },
      {
        field: 'assessed_student_count',
        message: 'property assessed_student_count should not exist',
      },
    ]);
  });

  it('names a missing array item by its full path', () => {
    expect(
      flattenValidationErrors([
        {
          property: 'schools',
          children: [
            {
              property: '0',
              value: null,
              constraints: { nestedValidation: 'must be an object' },
            },
          ],
        },
      ]),
    ).toEqual([{ field: 'schools.0', message: 'schools.0 is mandatory' }]);
  });
});
