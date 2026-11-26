import { ValidationError } from 'class-validator';

export function flattenValidationErrors(
  validationErrors: ValidationError[],
  parent = '',
): Array<{ field: string; message: string }> {
  return validationErrors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const ownErrors = Object.values(error.constraints ?? {}).map((message) => ({
      field,
      message,
    }));
    return [
      ...ownErrors,
      ...flattenValidationErrors(error.children ?? [], field),
    ];
  });
}
