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
});
