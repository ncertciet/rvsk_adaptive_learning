# RVSK Adaptive Learning (PAL) Backend Requirements

> Historical specification: the asynchronous ingestion, master-code, migration, and status requirements supersede conflicting statements and examples below. For current behavior and contracts, see the [README](../README.md) and [validation and flow guide](../docs/validation-and-flow.md).

## 1. Purpose and scope

Build a production-ready backend for RVSK Personalized Adaptive Learning (PAL). The service registers PAL programmes and synchronously ingests student/teacher enrolment and student assessment submissions. The three business APIs are:

1. `POST /api/v1/pal/programs` — register a PAL programme.
2. `POST /api/v1/pal/enrolment` — ingest student and teacher enrolment.
3. `POST /api/v1/pal/assessment` — ingest student assessment data.

The API request contracts in this document are external contracts: do not rename, remove, or restructure fields. Internal metadata and database columns may be added without changing these request bodies.

## 2. Technology and architecture

- Runtime: Node.js; framework: NestJS; language: TypeScript.
- Database: PostgreSQL; ORM and migrations: TypeORM.
- Configuration: dotenv/NestJS `ConfigModule`; validation: `class-validator` and `class-transformer`.
- API documentation: Swagger/OpenAPI at `http://localhost:3000/api-docs`.
- Tests: Jest, including unit and integration tests against an isolated test database.
- Use modular controllers, services, DTOs, entities, migrations, guards, exception filters, and common utilities.
- If the workspace already contains a project, inspect and preserve its working functionality; otherwise initialize the application.
- Process all ingestion synchronously in the HTTP request lifecycle using `async`/`await`. Do not add queues, workers, scheduled ingestion, fire-and-forget operations, or any success response before the transaction commits.

## 3. Configuration and operational requirements

- Read PostgreSQL settings from environment variables: `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `DB_SCHEMA`, `DB_SYNCHRONIZE`, and `DB_LOGGING`; use `PORT` and `NODE_ENV` for application configuration.
- Store all PAL tables, indexes, sequences, and migration history in the dedicated `rvsk_adaptive_learning` schema by default. Reject `public` as `DB_SCHEMA`; preserve existing rows and migration history when moving a legacy installation from `public`.
- Use database `rvsk_adaptive_learning` by default in documented setup.
- Never hardcode or expose credentials. Add `.env` to `.gitignore` and provide `.env.example` with placeholders only.
- Configure connection pooling and use TypeORM migrations; never enable `synchronize: true`.
- Include an academic-year seed mechanism and database/application setup instructions.
- Use ORM parameterized operations, validate/sanitize input, and prevent internal errors, SQL, stack traces, and credentials from appearing in API responses.
- Protect all PAL API routes with `Authorization: Bearer <token>` using a global NestJS guard and a `@Public()` metadata opt-out for explicitly public routes.
- Validate each token by calling `GET {AUTH_BASE_URL}/auth/me` with the same Bearer token and a 10-second timeout. Do not decode or locally trust JWTs.
- Require the external response envelope `response.data.data` with `is_active`, `id`, `username`, numeric `state_id` (optional per state-code fallback), and optional `role`. Reject inactive/invalid tokens with 401; return 503 on auth-service failures or unexpected response contracts.
- Attach the validated identity to the request user context. Convert numeric `state_id` to a two-digit state code and use `00` when absent.
- Require the request body's `state_code` to match that authenticated state on programme registration, enrolment, and assessment. Reject mismatches with HTTP 403 before invoking business services, irrespective of role; `00` is not a wildcard. Existing DTO validation continues to reject missing or malformed state codes.
- `AUTH_ENABLED` defaults to enabled. It may be disabled only for tests, where a clearly identified test user is attached. `AUTH_BASE_URL` is required when authentication is enabled. Never log tokens or credentials.

## 4. Academic-year master and relationships

Create `pal_academic_year_master` with a primary key, unique `academic_year_code` (for example `2026-27`), name, start/end dates, active flag, and created/updated timestamps.

Rules:

- API-1 resolves the request's `academic_year` code against this master and accepts only an existing active year, unless a separately approved business rule permits inactive years.
- One academic year may have many PAL programmes. Do not make `academic_year_id` unique in `pal_program_master`, and do not treat the year alone as a duplicate-registration key.
- Each PAL programme belongs to exactly one academic year.
- API-2 and API-3 must resolve the year through `pal_program_id`; neither request contains an `academic_year` field.

## 5. API-1 — PAL framework registration

### Request contract

`POST /api/v1/pal/programs`

```json
{
  "state_code": "07",
  "pal_program_name": "Foundational Learning Programme",
  "academic_year": "2026-27",
  "pal_application_name": "Learning App",
  "pal_platform_medium": 1,
  "pal_medium_of_instructions": ["Hindi", "English"],
  "integration_mechanism": "API",
  "technical_architecture": "Cloud-based application with REST API integration",
  "grades_covered": ["2", "3"],
  "pal_subjects_covered": ["Mathematics", "English"],
  "teacher_dashboard_availability": true
}
```

### Behavior and persistence

- Generate `pal_program_id` on the server; clients must not submit it. Use a unique, concurrency-safe identifier such as `PAL2026-001`.
- Validate required fields, the active academic year, and uniqueness according to an explicitly defined programme business key (not academic year alone).
- Persist programme details including instructional mediums and grade/subject child records atomically.
- Tables: `pal_program_master`, `pal_program_grade`, and `pal_program_subject`. The programme master contains an internal primary key, unique business ID, academic-year FK, state/programme/application/platform details, `pal_medium_of_instructions` as a PostgreSQL `text[]`, integration and architecture details, dashboard availability, registration status, and timestamps. Each child table stores its value and a programme relationship. Mediums remain a JSON array in the API.
- Expected success response:

```json
{
  "status": "success",
  "pal_program_id": "PAL2026-001",
  "message": "PAL programme registered successfully"
}
```

## 6. API-2 — student and teacher enrolment ingestion

### Request contract

`POST /api/v1/pal/enrolment`

```json
{
  "pal_program_id": "PAL2026-001",
  "state_code": "07",
  "submission_reference": "ENR-2026-0001",
  "schools": [
    {
      "udise_code": "07010100101",
      "teacher_enrolment": {
        "total_pal_enrolled_teachers": 25,
        "teacher_training_enrolled": 20,
        "teacher_training_trained": 18
      },
      "student_enrolment": [
        {
          "grade": "2",
          "subjects": [
            {
              "subject": "Mathematics",
              "gender_wise": [
                {"gender": "Male", "student_count": 30},
                {"gender": "Female", "student_count": 28},
                {"gender": "Transgender", "student_count": 2}
              ]
            },
            {
              "subject": "English",
              "gender_wise": [
                {"gender": "Male", "student_count": 29},
                {"gender": "Female", "student_count": 27},
                {"gender": "Transgender", "student_count": 1}
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

### Behavior, validation, and persistence

- Validate the programme exists and the supplied `state_code` matches it. Validate each UDISE code, grade and subject against the relevant master/programme data; reuse an existing RVSK school master if available rather than duplicating it.
- Allow only `Male`, `Female`, and `Transgender` unless an approved gender master is available.
- Counts are non-negative integers. `teacher_training_enrolled` and `teacher_training_trained` are optional. Enforce `teacher_training_trained <= teacher_training_enrolled <= total_pal_enrolled_teachers` for the values supplied.
- Preserve this hierarchy: school → teacher record; and school → grade → subject → gender → student count. Teacher data remains separate from student data.
- Tables: `pal_enrolment_submission` (programme FK, state, unique `submission_reference`, submission date/status, school count, timestamps); `pal_teacher_enrolment` (programme FK, one current record per programme + UDISE); `pal_student_enrolment` (programme FK, one current row per programme + UDISE + grade + subject + gender). Enforce these current-record keys with database uniqueness constraints.
- Replace matching counts rather than adding them. Insert new keys, including newly submitted subjects covered by the programme. Retain all omitted schools, grades, subjects, and genders unchanged.
- Support multiple schools per submission and multiple references per programme. Enrolment facts point to their latest source submission; submission metadata remains, but immutable historical copies of enrolment values are not retained.
- Process the complete request in one transaction. Any validation, update, or insertion failure rolls back the full request; do not return partial success. Serialize concurrent merges for the same programme.
- Reusing an enrolment reference for the same programme updates that submission's metadata and merges supplied facts. Reuse for another programme returns `409`. New references merge facts using the same programme-level keys.
- Keep HTTP `201` for successful enrolment inserts and updates. Report inserted and updated teacher/student counts separately from the rows actually affected.
- When upgrading historical snapshots, retain the latest value by submission date and submission ID for each matching key, including older keys omitted by later submissions. Back up before consolidation; a schema downgrade cannot reconstruct removed duplicate values.
- Expected success response:

```json
{
  "status": "success",
  "message": "Student and teacher enrolment data ingested successfully",
  "data": {
    "pal_program_id": "PAL2026-001",
    "submission_reference": "ENR-2026-0001",
    "total_schools_received": 1,
    "total_teacher_records_inserted": 1,
    "total_teacher_records_updated": 0,
    "total_student_records_inserted": 12,
    "total_student_records_updated": 0
  }
}
```

Derive all response counts from records actually persisted.

## 7. API-3 — student assessment ingestion

### Request contract

`POST /api/v1/pal/assessment`

The exact hierarchy is programme → `schools[]` → school `udise_code` and `grades[]` → `grade` and `subjects[]` → `subject` and `gender_assessment[]`. Each gender assessment object has exactly these contract fields:

```json
{
  "gender": "Male",
  "pre_assessed_student_count": 30,
  "post_assessed_student_count": 28,
  "pre_assessment_score": 42.5,
  "post_assessment_score": 68.75,
  "learning_improvement_percentage": 61.76,
  "time_usage_minutes": 120,
  "pre_assessment_date": "2026-07-10",
  "post_assessment_date": "2026-10-10"
}
```

The request envelope and hierarchy are:

```json
{
  "pal_program_id": "PAL2026-001",
  "state_code": "07",
  "schools": [
    {
      "udise_code": "07010100101",
      "grades": [
        {
          "grade": "2",
          "subjects": [
            {
              "subject": "Mathematics",
              "gender_assessment": [
                {
                  "gender": "Male",
                  "pre_assessed_student_count": 30,
                  "post_assessed_student_count": 28,
                  "pre_assessment_score": 42.5,
                  "post_assessment_score": 68.75,
                  "learning_improvement_percentage": 61.76,
                  "time_usage_minutes": 120,
                  "pre_assessment_date": "2026-07-10",
                  "post_assessment_date": "2026-10-10"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}
```

### Behavior, validation, and persistence

- Validate programme existence and matching state, UDISE code, programme grade/subject, and gender. Validate an assessment group against the merged current student enrolment for the same programme, school, grade, subject, and gender; assessed count must not exceed its current matching count. Partial enrolment requests must not hide previously submitted keys. Enrolment updates do not rewrite assessment values.
- `pre_assessment_score`, `post_assessment_score`, `time_usage_minutes`, `pre_assessment_date`, and `post_assessment_date` accept omission, `null`, or blank strings (including whitespace), stored as SQL `NULL`. These empty values clear previous values on matching facts. Other fields remain required.
- In `gender_assessment` only `gender` and `time_usage_minutes` are required; every other field is optional or may be empty. Supplied `pre_assessed_student_count`, `post_assessed_student_count` and `time_usage_minutes` must be non-negative integers; supplied scores and improvement percentage must be numeric. Validate supplied scores against a configurable programme score range rather than assuming a maximum of 100.
- Validate each supplied date as `YYYY-MM-DD` and require post-assessment date not to precede pre-assessment date only when both are supplied.
- Accept and validate the supplied `learning_improvement_percentage`; do not silently recalculate it. If automatic calculation is added later, the formula must be configurable and documented.
- Do not add a fixed cycle/frequency/schedule field to the request. Repeated submissions update matching facts and preserve omitted keys. `submission_reference` is not accepted in assessment requests, returned in responses, or stored; unknown-field validation rejects obsolete references with HTTP 400.
- Table: `pal_assessment_fact` (programme FK, UDISE, grade, subject, gender, count, supplied scores/improvement, usage minutes, pre/post dates, timestamps). Uniqueness is per programme + UDISE + grade + subject + gender; state and academic year are determined by the programme. There is no assessment submission table or persisted request-level metadata.
- Process all data in one transaction; rollback the entire request on failure. No partial success.
- Expected success response:

```json
{
  "status": "success",
  "message": "Student assessment data ingested successfully",
  "data": {
    "pal_program_id": "PAL2026-001",
    "total_schools_received": 1,
    "total_assessment_records_inserted": 12,
    "total_assessment_records_updated": 0
  }
}
```

Derive counts from persisted records.

## 8. Database relationship summary

- Academic year `1:N` PAL programmes.
- PAL programme `1:N` grade, subject, and enrolment submissions; mediums are an array column on the programme.
- PAL programme `1:N` current teacher records and student enrolment facts; each fact references its most recent source enrolment submission.
- PAL programme `1:N` current assessment facts.
- Student and assessment facts are traceable to programme and school, with facts grouped by grade, subject, and gender.
- Do not model programme-to-submission relationships as one-to-one.
- Use foreign keys, appropriate indexes, and database uniqueness constraints for business IDs and enrolment submission references; assessment references are not used.

## 9. Request validation, responses, and documentation

- Configure a global validation pipe with `whitelist: true`, `forbidNonWhitelisted: true`, and `transform: true`. Validate nested objects and arrays using nested DTO validation.
- Use a consistent success/error response structure. Errors must identify fields/messages without leaking internals.
- Status codes: `201` for new registration/ingestion; `200` for successful idempotent replay or retrieval; `400` for invalid input/business validation; `404` for missing programme/master data; `409` for duplicate/conflicting submissions; `500` for unexpected errors.
- Swagger documents all three methods, endpoints, headers, exact nested request examples, success/error responses, status codes, and validation rules.
- Maintain enrolment submission status/timestamps and assessment fact timestamps. Support reporting distinctions only in a way consistent with transaction/idempotency behavior.

## 10. Tests and deliverables

Provide unit and integration tests for all three APIs, covering valid flows, nested/multi-school and repeat submissions, validation/business failures, idempotency, and complete rollback. Assessment tests must cover enrolment matching, score/date/count validation, and current-value updates. Use an isolated test database; never run destructive tests against development data.

Required deliverables: complete NestJS application; configuration and `.env.example`; `.gitignore`; academic-year and PAL entities; migrations and seed mechanism; all controllers/services/DTOs; validation and business rules; transactions/idempotency; Swagger; exception handling/logging; unit/integration tests; README; sample API requests/responses; database and application run instructions.

## 11. Business confirmations required

Document and obtain decisions before treating these as fixed behavior:

1. Which programme fields constitute a duplicate registration/business key?
2. Enrolment confirmation: references are unique within that API but reusable for updates to the same programme; different-programme reuse conflicts. Assessments do not use submission references.
3. What is the authoritative UDISE school validation source and exact format rule?
4. What is the score range and precision for each programme/subject?
5. What is the allowed range/precision or calculation convention for `learning_improvement_percentage`?
6. Does `time_usage_minutes` mean group total or average per student?
7. Enrolment matching confirmation: assessments use merged current programme/school/grade/subject/gender values, not the latest submitted subset.
8. May inactive academic years ever be used for new programme registration?
9. Are submission lifecycle states beyond accepted/rejected/duplicate/superseded required, and how should failed submissions be retained when ingestion is atomic?

