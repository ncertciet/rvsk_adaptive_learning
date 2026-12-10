import { ValidationError } from 'class-validator';

// The validation pipe removes the value from errors that have child errors,
// so only errors that still carry a value can be checked for a missing field.
function isMissingValue(error: ValidationError): boolean {
  if (!Object.prototype.hasOwnProperty.call(error, 'value')) {
    return false;
  }
  if (error.constraints?.whitelistValidation) {
    return false;
  }
  const value: unknown = error.value;
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '')
  );
}

export function flattenValidationErrors(
  validationErrors: ValidationError[],
  parent = '',
): Array<{ field: string; message: string }> {
  return validationErrors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const messages = Object.values(error.constraints ?? {});
    // A missing required field fails every rule on it (type, minimum, maximum
    // and so on); report it once as mandatory instead.
    const ownErrors =
      messages.length > 0 && isMissingValue(error)
        ? [
            {
              field,
              message: `${/^\d+$/.test(error.property) ? field : error.property} is mandatory`,
            },
          ]
        : messages.map((message) => ({ field, message }));
    return [
      ...ownErrors,
      ...flattenValidationErrors(error.children ?? [], field),
    ];
  });
}
