# Application flow, validations and error codes

This document describes the current implementation, not proposed business rules. HTTP paths below use the default `API_PREFIX=api/v1`; replace that prefix with the configured value. HTTP errors use HTTP status codes; terminal background errors also include the string codes documented below.

## High-level flow

```mermaid
flowchart TD
    A[Start application] --> B[Validate environment and connect to PostgreSQL]
    B --> C[Receive request under API_PREFIX]
    C --> D{Health endpoint?}
    D -- Yes --> H[Run SELECT 1 and return component status]
    D -- No --> E[Validate Bearer token with external auth service]
    E --> F[Check request state against authenticated user]
    F --> G[Transform and validate request DTO]
    G --> I[Apply endpoint business validations]
    I --> J{Programme or ingestion?}
    J -- Programme --> P[Write programme and return 201]
    J -- Ingestion --> Q[Reserve reference if applicable and queue job atomically]
    Q --> K[Return 202 and job ID]
    K --> W[Worker revalidates and writes batches]
    W --> S[Poll submission status]
    E --> L[Return error]
    F --> L
    G --> L
    I --> L
    J --> L
```

For setup, master provisioning, legacy migration and queue permissions see [database setup](../README.md#database-setup). Migrations and academic-year seeding are separate steps, so a failed seed can be retried after correcting the configuration. Startup configuration and migration/seed failures are not HTTP responses.

The usual business sequence is:

1. Provision medium and subject master codes and register a programme against a seeded, active academic year.
2. Submit enrolment and/or assessments for that programme; assessments do not depend on enrolment.
3. Poll each submission job for its final outcome.
4. Use the public health endpoint to check the application and database independently of the external authentication service.

Validation and queue insertion are synchronous; background jobs process up to `SCHOOLS_PER_BATCH` schools (default 25) per transaction. A later failure can leave earlier batches committed. Retries may reapply batches, and concurrent jobs are not ordered by submission time. Programme row locks serialize individual batch transactions; last database write wins.

Sources: [application setup](../src/app.module.ts), [HTTP setup](../src/configure-http-app.ts), [database setup](../README.md#database-setup).

## HTTP status and error response

| HTTP status | Meaning in this application |
|---|---|
| 200 | Health check or submission-status lookup succeeded. |
| 201 | Programme registration succeeded. |
| 202 | Ingestion was validated and queued; processing is not yet confirmed. |
| 400 | DTO validation failed, or a request violates a business rule. |
| 401 | Bearer token is missing, malformed, invalid, rejected by the auth service, or belongs to an inactive user. |
| 403 | Request `state_code` differs from the authenticated user's state. |
| 404 | An academic year, PAL programme or same-state submission job does not exist; an unknown route also returns 404. |
| 409 | Duplicate programme or enrolment reference conflict. |
| 413 | Request body exceeds its allowed size; enrolment and assessment accept JSON bodies up to 200 MiB. |
| 500 | Unexpected exception, such as an unhandled database error. |
| 503 | Authentication service unavailable or invalid, assessment score range missing, or the database health check failed. |

Except for the health endpoint's own 503 response, errors handled by the global exception filter have this shape:

```json
{
  "status": "error",
  "message": "Validation failed",
  "errors": [
    { "field": "schools.0.udise_code", "message": "udise_code must match ... regular expression" }
  ],
  "path": "/api/v1/pal/enrolment",
  "timestamp": "2026-11-26T06:27:20.302Z"
}
```

The example message is illustrative; actual decorator messages depend on the failing rule. Nested validation paths contain dot-separated property names and array indexes. Multiple errors may be returned. Business exceptions typically have an `errors` entry with `field: "request"`; the state authorization failure uses `field: "state_code"`.

The filter masks **all HTTP 5xx exception messages** as `Unexpected server error`, including 503 exceptions from authentication or assessment configuration. Unexpected errors are also masked. The server logs 4xx responses as warnings and 5xx/unexpected exceptions as errors. Do not rely on the client response to distinguish the underlying 5xx cause; inspect server logs. The health endpoint handles its database failure separately and returns the component response described below.

Sources: [validation flattening](../src/common/request-validation.ts), [exception filter](../src/common/http-exception.filter.ts).

## Common request and authentication validations

| Validation | Result on failure |
|---|---|
| Protected PAL requests require `Authorization: Bearer <token>`. The header must match exactly, with one space after `Bearer`; the token must contain only letters, digits, `.`, `_`, `=`, or `-` and be 10-4096 characters long. | 401 |
| The external `GET {AUTH_BASE_URL}/auth/me` call forwards the token and has a 10-second timeout. An upstream 401 or `is_active: false` is treated as an invalid/inactive token. | 401 |
| Other upstream failures, timeouts, missing auth configuration, or an unexpected auth response produce a service-unavailable exception. | 503, with a masked response |
| The auth response must contain a `data` object with `is_active: true`, a non-empty string or finite numeric `id`, and a non-empty string `username`. Optional `state_id` must be an integer from 0 to 99; optional `role` must be a string. Missing/null `state_id` becomes `00`; other IDs are padded to two digits. | 503 for invalid response data |
| When the request body has a string `state_code`, its trimmed value must equal the authenticated user's state. No role, including state `00`, is a wildcard. This guard runs before DTO validation. | 403 |
| DTOs reject unknown properties at any validated nesting level, including the obsolete assessment `submission_reference`. Required strings, arrays, nested objects and types must satisfy the endpoint rules below. | 400 |

String fields marked for trimming in the DTOs are trimmed before their validations and business checks. Non-empty arrays must contain at least one item. Numeric DTO fields require JSON numbers of the specified type; they are not documented as accepting numeric strings.

`AUTH_ENABLED=false` is allowed only with `NODE_ENV=test`. In that mode the guard supplies a test identity and returns before token and state checks; this is not a production bypass. `GET /health` is public and does not call the auth service.

Sources: [auth guard](../src/auth/auth.guard.ts), [auth service](../src/auth/auth.service.ts), [HTTP validation pipe](../src/configure-http-app.ts).

## Programme registration

`POST /api/v1/pal/programs` returns 201 and a generated `pal_program_id` on success. Its DTO rules return **400** on failure:

| Field | Validation |
|---|---|
| `state_code` | Trimmed string of exactly two digits; also subject to the 403 state guard. |
| `academic_year` | Trimmed string matching `YYYY-YY` (four digits, hyphen, two digits). |
| `pal_program_name`, `pal_application_name` | Trimmed non-empty strings, maximum 200 characters each. |
| `pal_platform_medium` | Required code `1` (Mobile), `2` (Web) or `3` (Both), sent as a number (a numeric string such as `"2"` is also accepted). Any other value, including a text such as `Mobile`, is rejected with `pal_platform_medium must be 1 (Mobile), 2 (Web) or 3 (Both)`. The programme stores the matching name from `pal_platform_medium_master`. |
| `integration_mechanism` | Trimmed non-empty string, maximum 100 characters. |
| `technical_architecture` | Trimmed non-empty string. |
| `pal_medium_of_instructions` | Non-empty array of trimmed non-empty medium master codes, each at most 100 characters. |
| `grades_covered` | Non-empty array of trimmed non-empty strings, each at most 20 characters. |
| `pal_subjects_covered` | Non-empty array of trimmed non-empty subject master codes, each at most 100 characters. |
| `teacher_dashboard_availability` | Required boolean. |

Additional business validations:

| Validation | HTTP status |
|---|---|
| Mediums, grades and subjects must each be unique within their respective arrays after trimming. Comparison is case-sensitive. | 400 |
| Each medium code and subject code must exist and be active (`is_active = true`) in `rvsk_masters.medium_master` or `rvsk_masters.subject_master` (schema from `MASTER_SCHEMA`). | 400 |
| Academic year code must exist. | 404 |
| Academic year must be active. | 400 |
| `pal_platform_medium` must exist in `pal_platform_medium_master`. | 400 |
| `(academic year, state code, programme name)` must be unique. A detected PostgreSQL unique violation during registration also maps to a conflict. | 409 |

After validation the transaction obtains a sequence value, creates an ID in the form `PAL<starting-year>-<sequence>` (sequence padded to at least three digits), then saves the programme, grades and subjects. Sequence/database failures not mapped to a conflict are unexpected errors (500).

Sources: [programme DTO](../src/pal-framework/dto/register-program.dto.ts), [programme service](../src/pal-framework/pal-framework.service.ts).

## Teacher and student enrolment

`POST /api/v1/pal/enrolment` returns 202 and a job ID after synchronous validation and queue insertion. DTO violations return **400**:

| Field | Validation |
|---|---|
| `pal_program_id` | Trimmed non-empty string, maximum 30 characters. |
| `state_code` | Trimmed string of exactly two digits; also subject to the 403 state guard. |
| `submission_reference` | Trimmed non-empty string, maximum 100 characters. |
| `schools` | Non-empty array of school objects. |
| `schools[].udise_code` | Trimmed string of exactly 11 digits. This is format validation, not a lookup against a school master. |
| `schools[].teacher_enrolment` | Required nested object. `total_pal_enrolled_teachers` is a required integer from 0 to 2147483647. `teacher_training_enrolled` and `teacher_training_trained` are optional: when supplied they are integers from 0 to 2147483647; omitted, `null` or blank values are stored as `NULL`. |
| `schools[].student_enrolment` | Non-empty array. Each `grade` is a trimmed non-empty string of at most 20 characters and has a non-empty `subjects` array. |
| `subjects[].subject` | Trimmed non-empty subject master code, maximum 100 characters. |
| `subjects[].gender_wise` | Non-empty array. Each `gender` is exactly `Male`, `Female` or `Transgender` after trimming, and each `student_count` is an integer from 0 to 2147483647. |

Additional business validations:

| Validation | HTTP status |
|---|---|
| Programme must exist. | 404 |
| Request state must match the programme's state, independently of the authenticated-user state check. | 400 |
| School UDISE codes must not repeat; within a school, grades must not repeat; within a grade, subjects must not repeat; within a subject, genders must not repeat. A duplicate student fact is also rejected. | 400 |
| `teacher_training_trained <= teacher_training_enrolled <= total_pal_enrolled_teachers`, checked for the values supplied. If only `teacher_training_trained` is sent, it must not exceed `total_pal_enrolled_teachers`. | 400 |
| Every requested grade and subject must be covered by the programme. | 400 |
| A `submission_reference` already belonging to another programme cannot be reused, including a detected unique-reference race. Reuse for the same programme is allowed. | 409 |

The service validates the full request and atomically reserves the reference for that programme while queuing the job. Workers create or update submission metadata and upsert teachers by `(programme, UDISE)` and students by `(programme, UDISE, grade, subject, gender)`. Supplied counts replace matching values; omitted keys remain unchanged. Reference ownership remains reserved even if a job fails.

Sources: [enrolment DTO](../src/pal-enrolment/dto/create-enrolment.dto.ts), [enrolment service](../src/pal-enrolment/pal-enrolment.service.ts).

## Student assessment

`POST /api/v1/pal/assessment` returns 202 and a job ID after synchronous validation and queue insertion. DTO violations return **400**:

| Field | Validation |
|---|---|
| `pal_program_id` | Trimmed non-empty string, maximum 30 characters. |
| `state_code` | Trimmed string of exactly two digits; also subject to the 403 state guard. |
| `schools` | Required non-empty array. Each `udise_code` is a trimmed string of exactly 11 digits. |
| `schools[].grades` | Non-empty array. Each `grade` is a trimmed non-empty string of at most 20 characters and has a non-empty `subjects` array. |
| `subjects[].subject` | Trimmed non-empty subject master code, maximum 100 characters. |
| `subjects[].gender_assessment` | Non-empty array; each trimmed `gender` is exactly `Male`, `Female` or `Transgender`. |
| `pre_assessed_student_count`, `post_assessed_student_count` | Optional integers from 0 to 2147483647: the number of students who took the pre-assessment and the post-assessment. The removed `assessed_student_count` field is rejected as an unknown property. No relationship between the two counts is enforced. |
| `learning_improvement_percentage` | Optional finite number. It is stored as supplied, not recalculated; no percentage range is enforced. |

Only `gender` and `time_usage_minutes` are required in each `gender_assessment` entry. Every other field in the entry may be omitted, `null` or a blank string, and is then stored as `NULL`, clearing any previous value on the matching record.
| `pre_assessment_score`, `post_assessment_score` | Optional finite numbers; supplied values are also checked against the configured score range. |
| `time_usage_minutes` | Required integer from 0 to 2147483647. Missing, `null` or blank returns `time_usage_minutes is mandatory`. |
| `pre_assessment_date`, `post_assessment_date` | Optional valid calendar dates in exact `YYYY-MM-DD` form. |

The five optional scores/usage/date fields accept omission, `null`, or blank strings (including whitespace). Blank strings become `null`; these values clear the corresponding existing values when a matching record is updated.

Additional business validations:

| Validation | HTTP status |
|---|---|
| Both `ASSESSMENT_SCORE_MIN` and `ASSESSMENT_SCORE_MAX` must be configured before assessment ingestion. | 503, with a masked response |
| Programme must exist and the request state must equal its state. | 404 if absent; 400 on state mismatch |
| School UDISE codes, grades per school, subjects per grade and genders per subject must not repeat. A duplicate assessment fact is also rejected. | 400 |
| Grade and subject must be covered by the programme. | 400 |
| Supplied scores must be within the configured inclusive minimum and maximum. | 400 |
| When both dates are supplied, the post-assessment date must not precede the pre-assessment date. | 400 |

No student enrolment lookup or pre/post assessed-count-versus-enrolment check is performed. After validation, workers replace matching assessment facts and insert new keys; omitted keys remain unchanged. There is no assessment submission table or assessment reference.

Sources: [assessment DTO](../src/pal-assessment/dto/create-assessment.dto.ts), [assessment service](../src/pal-assessment/pal-assessment.service.ts).

## Submission status and background errors

`GET /api/v1/pal/submissions/:jobId` requires a Bearer token and only returns jobs belonging to the authenticated state. A malformed UUID returns 400; an unknown, deleted, or other-state job returns 404. A 200 response contains `job_id`, `type`, `status`, `created_at`, and `completed_at` (which can be null).

| Status | Meaning |
|---|---|
| `created`, `retry`, `active` | Queued, waiting for retry, or processing. |
| `completed` | All batches completed. |
| `failed` | Retries exhausted; `error.code` is `INGESTION_FAILED`. Some batches may have committed. |
| `expired` | An unprocessed/retrying job was archived after its retention deadline; `error.code` is `INGESTION_EXPIRED`. Some batches may have committed. |
| `cancelled` | The queue job was cancelled. |

Jobs have two retries with a 10-second delay. Revalidation or a database change after acceptance may still cause failure. Completed and failed jobs are archived after approximately 12 hours; archived jobs are deleted approximately seven days later. Unprocessed jobs can expire after seven days. The queue contains the request payload; the status API does not expose it or internal error details. Monitor the job and investigate failures in server logs before resubmission.

## Health

`GET /api/v1/health` is public. It runs `SELECT 1` against the configured PostgreSQL data source; it does not check the external auth service.

| Database check | HTTP status | Overall status | Application component | Database component |
|---|---|---|---|---|
| Succeeds | 200 | `up` | `up` | `up` |
| Fails | 503 | `down` | `up` | `down` |

Both responses include a UTC ISO-8601 `timestamp`. The 503 health response is not the global error envelope; it has the same component structure as the successful response. Database error details are logged, not returned.

```json
{
  "status": "up",
  "components": [
    { "name": "application", "status": "up" },
    { "name": "database", "status": "up" }
  ],
  "timestamp": "2026-11-26T06:27:20.302Z"
}
```

Sources: [health controller](../src/health/health.controller.ts), [health service](../src/health/health.service.ts).

## Startup and seed validation

These failures prevent startup or cause the seed command to fail; they do **not** have HTTP status codes.

| Setting | Validation |
|---|---|
| `NODE_ENV` | Optional string, default `development`. |
| `PORT`, `DB_PORT`, `DB_POOL_SIZE` | Positive integers; defaults are 3000, 5432 and 10. |
| `API_PREFIX` | Optional, defaults to `api/v1`; non-empty slash-separated segments containing only letters, digits, `_` or `-`, with no leading/trailing slash. |
| `DB_HOST`, `DB_DATABASE` | Optional strings; defaults are `localhost` and `rvsk_adaptive_learning`. |
| `DB_USERNAME`, `DB_PASSWORD` | Username must be a non-empty string; password must be a string. Database credentials must actually connect successfully. |
| `DB_SCHEMA` | Valid PostgreSQL-style identifier: begins with a letter or `_`, followed by letters, digits or `_`; `public`, in any case, is rejected. |
| `DB_SYNCHRONIZE`, `DB_LOGGING`, `AUTH_ENABLED`, `LOG_TO_FILE` | Boolean strings. `DB_SYNCHRONIZE` must be `false`; `AUTH_ENABLED=false` is permitted only in test mode. |
| `AUTH_BASE_URL` | Valid URL when supplied and required when authentication is enabled. |
| `LOG_DIR` | Non-empty string when supplied. |
| `ASSESSMENT_SCORE_MIN`, `ASSESSMENT_SCORE_MAX` | Optional numeric strings, but must be configured together, finite and ordered minimum <= maximum. Both absent are accepted at startup, but assessment requests then return 503. |
| `ACADEMIC_YEARS` | Required by the seed command. Comma-separated entries use `YYYY-YY:name`; a code without `:name` uses the code as its name. Codes must match `YYYY-YY` and names must be non-empty. Empty comma-separated entries are ignored; at least one entry is required. |

The seed upserts the supplied academic years as active by code. Invalid/missing seed configuration or a database error causes a nonzero command exit. For example, an invalid academic-year entry is not an API 400.

Sources: [environment validation](../src/config/environment.ts), [schema validation](../src/database/database-schema.ts), [academic-year seed](../src/database/seed-academic-years.ts).

## Database enforcement

The [initial migration](../src/database/migrations/1796500000000-CreatePalSchema.ts) and [masters migration](../src/database/migrations/1796600000000-CreatePalMasters.ts) provide a second line of validation. They enforce required columns and foreign keys, unique academic-year and programme IDs, the programme business key, unique programme grade/subject and enrolment reference, and the programme-level teacher, student and assessment keys. Medium and subject codes are checked by the API against the shared master schema; there are no foreign keys to it. They also check:

- Academic-year start date is not after end date when both are present.
- Submission school count is positive.
- Teacher, student, pre-assessed and post-assessed counts are non-negative; trained <= training enrolled <= total teachers.
- Student and assessment genders are `Male`, `Female` or `Transgender`.
- Assessment usage is non-negative when present; post-assessment date is not before pre-assessment date when both are present.

Database constraints are not all translated into validation-specific HTTP codes. Programme-registration unique violations and enrolment-reference conflicts are explicitly mapped to 409; an otherwise unhandled constraint or database failure normally becomes a masked 500. The database is not a substitute for the API's request validation.
