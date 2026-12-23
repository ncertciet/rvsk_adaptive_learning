# RVSK Adaptive Learning API: Technical Documentation

Backend service for the PAL (Personalized Adaptive Learning) programme. States register PAL programmes, then submit school-level teacher enrolment, student enrolment and student assessment data. The two data submissions are validated immediately and processed in the background.

This document describes the code as it is in the repository. It links to the existing detailed guides instead of repeating them:

| Document | Contents |
|---|---|
| [`validation-and-flow.md`](./validation-and-flow.md) | Every field rule, HTTP status and error code per endpoint |
| [`database-relationships.md`](./database-relationships.md) | Entity-relationship diagram and table keys |
| [`../README.md`](../README.md) | Setup and day-to-day commands |
| [`rvsk-adaptive-learning.postman_collection.json`](./rvsk-adaptive-learning.postman_collection.json) | Importable Postman requests |
| [`sample-enrolment-10mb.json`](./sample-enrolment-10mb.json), [`sample-assessment-10mb.json`](./sample-assessment-10mb.json) | About 10 MB sample request bodies |

---

## 1. Technology stack

| Area | Technology |
|---|---|
| Runtime and language | Node.js 20 or later, TypeScript 5 (compiled to CommonJS, target ES2021) |
| Framework | NestJS 11 on Express |
| Database | PostgreSQL 14 or later, accessed with TypeORM 0.3 and `pg` |
| Background queue | pg-boss **9.0.3** (stored in PostgreSQL) |
| Validation | `class-validator` and `class-transformer` |
| API docs | `@nestjs/swagger` (served at `/api-docs`) |
| External calls | `@nestjs/axios` (authentication service) |
| Tests | Jest 30, ts-jest, supertest |
| Code quality | ESLint 9, Prettier |

pg-boss is pinned to version 9 on purpose. Its tables are shared with another service (accreditation), and version 9 matches that service's table layout (queue schema version 20). Moving to pg-boss 10 would upgrade the shared tables.

---

## 2. Architecture

```mermaid
flowchart LR
    Client[API client] -->|HTTPS + Bearer token| API[NestJS API]
    API -->|GET /auth/me| Auth[External auth service]
    API -->|read/write| AppSchema[(rvsk_adaptive_learning<br/>PAL business tables)]
    API -->|read only| Masters[(rvsk_masters<br/>medium_master, subject_master)]
    API -->|enqueue / poll| Queue[(pgboss<br/>job, archive, ...)]
    Queue -->|4 workers in the same process| API
```

- One Node.js process serves HTTP requests and also runs the four queue workers.
- All data lives in one PostgreSQL database, split across three schemas (see section 6).
- The API does not decode JWTs. Every protected request is checked by calling the external authentication service.

### 2.1 Modules

| Module | Folder | Responsibility |
|---|---|---|
| `AuthModule` | `src/auth` | Global guard. Checks the Bearer token with the auth service and matches the request `state_code` to the user's state. |
| `PalFrameworkModule` | `src/pal-framework` | `POST /pal/programs`. Registers a programme and generates its ID. |
| `PalEnrolmentModule` | `src/pal-enrolment` | `POST /pal/enrolment`. Validation rules and the database write for teacher and student enrolment. |
| `PalAssessmentModule` | `src/pal-assessment` | `POST /pal/assessment`. Validation rules and the database write for assessments. |
| `IngestionModule` | `src/ingestion` | Queue (pg-boss), worker processing, and `GET /pal/submissions/:jobId`. |
| `HealthModule` | `src/health` | `GET /health`. Public check of the API and the database. |
| Common | `src/common` | Global exception filter, validation error formatting, file logger. |
| Config | `src/config` | Environment variable validation. |
| Database | `src/database` | Entities, data source, migrations, academic-year seed. |
| Swagger | `src/swagger` | Swagger decorators and examples for the PAL endpoints. |

### 2.2 Project structure

```text
src/
  main.ts                    Starts the app, reads PORT and API_PREFIX
  app.module.ts              Wires the modules, ConfigModule and TypeORM
  configure-http-app.ts      Body limits, global prefix, validation pipe, exception filter, Swagger
  auth/                      AuthGuard, AuthService, @Public() decorator
  common/                    http-exception.filter, request-validation, file-logger
  config/environment.ts      Environment variable rules (fails startup on bad values)
  database/
    entities.ts              TypeORM entities for the PAL tables
    database-options.ts      Builds the TypeORM options from the environment
    database-schema.ts       Schema name checks (DB schema and master schema)
    data-source.ts           Data source used by the migration commands
    seed-academic-years.ts   Upserts the ACADEMIC_YEARS list
    migrations/              Seven migrations (section 6.4)
  health/  ingestion/  pal-framework/  pal-enrolment/  pal-assessment/  swagger/
test/                        End-to-end tests and the test master-schema helper
docs/                        Documentation, Postman collection, sample files, reference SQL
specs/                       Requirements and task notes (ignored by git)
```

---

## 3. Request lifecycle

Every request passes through the same steps, in this order:

```mermaid
flowchart TD
    A[HTTP request] --> B{Body size OK?<br/>200 MiB enrolment/assessment<br/>100 KB elsewhere}
    B -- no --> X413[413]
    B -- yes --> C{Public route?<br/>GET /health}
    C -- yes --> H[Health check]
    C -- no --> D[AuthGuard: Bearer token check<br/>via external auth service]
    D -- invalid --> X401[401]
    D -- ok --> E{body.state_code equals<br/>user state?}
    E -- no --> X403[403]
    E -- yes --> F[ValidationPipe: DTO rules]
    F -- invalid --> X400[400 Validation failed]
    F -- ok --> G[Controller and service]
    G --> R[Response]
```

1. **Body parsing.** `POST /pal/enrolment` and `POST /pal/assessment` accept JSON up to 200 MiB. All other routes use Express's default limit. A larger body returns 413.
2. **Authentication.** See section 4. This runs before request validation, so an invalid token always returns 401 first.
3. **State check.** If the body has a string `state_code`, it must equal the user's two-digit state or the request returns 403. State `00` is not a wildcard.
4. **Validation.** `ValidationPipe` runs with `whitelist`, `forbidNonWhitelisted` and `transform`. Unknown fields are rejected, and strings marked for trimming are trimmed.
5. **Business rules.** The service checks things that need the database (programme exists, grades and subjects are covered, codes exist in the masters).

### 3.1 Error responses

Every error from the global exception filter has the same shape:

```json
{
  "status": "error",
  "message": "Validation failed",
  "errors": [
    { "field": "schools.0.teacher_enrolment.total_pal_enrolled_teachers",
      "message": "total_pal_enrolled_teachers is mandatory" }
  ],
  "path": "/api/v1/pal/enrolment",
  "timestamp": "2026-12-01T06:27:20.302Z"
}
```

- `field` is the full dotted path, including array positions (`schools.0...`).
- A missing, `null` or blank required field is reported once as `<field> is mandatory`. A value that is present but wrong keeps its specific message, for example `student_count must be an integer number`. This is done in `src/common/request-validation.ts`.
- All 5xx responses show only `Unexpected server error`. The real cause is written to the log.
- 4xx responses are logged as warnings, and 5xx responses and unexpected exceptions as errors with a stack trace.
- `GET /health` handles its own 503 and does not use this shape.

| Status | Meaning |
|---|---|
| 200 | Health or status lookup succeeded |
| 201 | Programme registered |
| 202 | Enrolment or assessment validated and queued (not yet saved) |
| 400 | Validation failed, or a business rule was broken |
| 401 | Missing, malformed, invalid or inactive Bearer token |
| 403 | Request `state_code` differs from the user's state |
| 404 | Academic year, programme or job not found, or unknown route |
| 409 | Duplicate programme, or `submission_reference` already used by another programme |
| 413 | Body larger than allowed |
| 500 | Unexpected error |
| 503 | Auth service unavailable or returned an unexpected response, assessment score range not configured, or database down on `/health` |

The full rule list for every field is in [`validation-and-flow.md`](./validation-and-flow.md).

---

## 4. Authentication and authorisation

`AuthGuard` is registered globally (`APP_GUARD`). Routes marked `@Public()` skip it; only `GET /health` is public.

1. The `Authorization` header must be exactly `Bearer <token>`. The token may contain only letters, digits, `.`, `_`, `=` and `-`, and must be 10 to 4096 characters.
2. `AuthService` calls `GET {AUTH_BASE_URL}/auth/me` with the same token and a 10-second timeout.
3. Outcomes:
   - Upstream 401, or `is_active: false`: 401.
   - Any other failure, timeout, or a response that is not the expected shape: 503.
4. The response must contain `data.is_active: true`, a non-empty `data.id` and `data.username`. Optional `data.state_id` (integer 0 to 99) becomes the two-digit `stateCode`; a missing `state_id` becomes `00`. Optional `data.role` must be a string.
5. The user is stored on `request.user`. The status endpoint uses `request.user.stateCode` to show a caller only its own state's jobs.

`AUTH_ENABLED=false` is allowed only when `NODE_ENV=test`. The app refuses to start otherwise. In test mode every request is given a fixed test identity with state `00`.

---

## 5. API reference

Paths below use the default prefix `API_PREFIX=api/v1`. Swagger (`/api-docs`) is not under the prefix. All routes except health need `Authorization: Bearer <token>`.

| Method | Path | Success | Purpose |
|---|---|---|---|
| GET | `/api/v1/health` | 200 | Public check of the API and the database |
| POST | `/api/v1/pal/programs` | 201 | Register a PAL programme |
| POST | `/api/v1/pal/enrolment` | 202 | Queue teacher and student enrolment |
| POST | `/api/v1/pal/assessment` | 202 | Queue student assessments |
| GET | `/api/v1/pal/submissions/:jobId` | 200 | State of a queued submission |

### 5.1 Health

`200` with both components `up`, or `503` with the overall and database status `down`. It runs `SELECT 1` and does not call the auth service.

```json
{ "status": "up",
  "components": [ { "name": "application", "status": "up" }, { "name": "database", "status": "up" } ],
  "timestamp": "2026-12-01T10:49:06.202Z" }
```

### 5.2 Register programme: `POST /pal/programs`

Saved immediately in one transaction. Returns `201`.

```json
{
  "state_code": "01",
  "pal_program_name": "Foundational Learning Programme",
  "academic_year": "2026-27",
  "pal_application_name": "Learning App",
  "pal_platform_medium": 1,
  "pal_medium_of_instructions": ["HIN", "ENG"],
  "integration_mechanism": "API",
  "technical_architecture": "Cloud-based application with REST API integration",
  "grades_covered": ["2", "3"],
  "pal_subjects_covered": ["MATH", "L_ENG"],
  "teacher_dashboard_availability": true
}
```

Response: `{ "status": "success", "pal_program_id": "PAL2026-012", "message": "PAL programme registered successfully" }`

- All fields are required. Mediums, grades and subjects must each be unique within their list.
- `pal_platform_medium` is a code: `1` = Mobile, `2` = Web, `3` = Both (a number, or a numeric string such as `"2"`). Anything else returns 400. The code is looked up in `pal_platform_medium_master` and the programme stores the name (`Mobile`, `Web` or `Both`).
- Medium and subject codes must exist in `rvsk_masters.medium_master` / `subject_master` with `is_active = true`, otherwise 400 (`Invalid medium code` or `Invalid subject code`).
- The academic year must exist (404) and be active (400).
- `(academic year, state_code, pal_program_name)` must be unique (409).
- The ID is `PAL<start year>-<sequence>`, with the sequence from `pal_program_id_seq` padded to at least three digits.

### 5.3 Enrolment: `POST /pal/enrolment`

```json
{
  "pal_program_id": "PAL2026-012",
  "state_code": "01",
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
        { "grade": "2",
          "subjects": [
            { "subject": "MATH",
              "gender_wise": [
                { "gender": "Male", "student_count": 30 },
                { "gender": "Female", "student_count": 28 },
                { "gender": "Transgender", "student_count": 2 } ] } ] } ]
    }
  ]
}
```

- Required: `pal_program_id`, `state_code`, `submission_reference`, `schools[]` (with `udise_code`, `teacher_enrolment.total_pal_enrolled_teachers`, `student_enrolment[]`). `teacher_training_enrolled` and `teacher_training_trained` are optional; when sent, `trained <= enrolled <= total`.
- `gender` must be exactly `Male`, `Female` or `Transgender`.
- `udise_code` is 11 digits (format only; there is no school master lookup).
- The programme must exist (404) and belong to the request state (400). Every grade and subject must be covered by the programme (400). Duplicates of school, grade, subject or gender inside the request are rejected (400).
- Returns `202` with `{ "status": "submitted", "job_id": "<uuid>" }`.

### 5.4 Assessment: `POST /pal/assessment`

```json
{
  "pal_program_id": "PAL2026-012",
  "state_code": "01",
  "schools": [
    { "udise_code": "07010100101",
      "grades": [
        { "grade": "2",
          "subjects": [
            { "subject": "MATH",
              "gender_assessment": [
                { "gender": "Male",
                  "pre_assessed_student_count": 30,
                  "post_assessed_student_count": 28,
                  "pre_assessment_score": 42.5,
                  "post_assessment_score": 68.75,
                  "learning_improvement_percentage": 61.76,
                  "time_usage_minutes": 120,
                  "pre_assessment_date": "2026-07-10",
                  "post_assessment_date": "2026-10-10" } ] } ] } ] }
  ]
}
```

- In each `gender_assessment` entry `gender` and `time_usage_minutes` are required. The counts, scores, `learning_improvement_percentage` and dates may be left out, `null` or blank, and are then stored as `NULL`.
- Counts and minutes must be whole numbers from 0 to 2147483647. Scores must be inside the configured range. Dates must be real `YYYY-MM-DD` dates, and the post date must not be earlier than the pre date.
- `ASSESSMENT_SCORE_MIN` and `ASSESSMENT_SCORE_MAX` must be configured, otherwise the request returns 503. There is no default range.
- There is no `submission_reference` and no enrolment is required first.
- Returns `202` with `{ "status": "submitted", "job_id": "<uuid>" }`.

### 5.5 Submission status: `GET /pal/submissions/:jobId`

`jobId` must be a UUID (400 otherwise). A job from another state, or one that no longer exists, returns 404.

```json
{ "job_id": "3da46cb2-879e-4e8d-a22e-5551e987a7ab", "type": "enrolment",
  "status": "completed", "created_at": "2026-12-01T06:27:20.302Z", "completed_at": "2026-12-01T06:27:21.302Z" }
```

| `status` | Meaning |
|---|---|
| `created`, `retry` | Waiting to be processed or retried |
| `active` | A worker is processing it |
| `completed` | All batches were saved |
| `failed` | Failed after retries. Includes `error.code: INGESTION_FAILED`. Some batches may already be saved. |
| `expired` | Archived without being processed. Includes `error.code: INGESTION_EXPIRED`. |
| `cancelled` | Cancelled in the queue |

---

## 6. Data layer

### 6.1 Three schemas in one database

| Schema | Owner | Contents | This project's access |
|---|---|---|---|
| `rvsk_adaptive_learning` (`DB_SCHEMA`) | This project | PAL business tables and `pal_migrations` | Reads and writes. Migrations manage it. `public` is rejected. |
| `rvsk_masters` (`MASTER_SCHEMA`) | Shared, outside this project | `medium_master`, `subject_master` | Read only. No migration creates it. |
| `pgboss` (`PGBOSS_SCHEMA`) | Shared with the accreditation service | pg-boss tables (`job`, `archive`, `schedule`, `subscription`, `version`) | Reads and writes through pg-boss. No migration creates it. |

`rvsk_masters` and `pgboss` already exist in dev and production. For a local database, create them once (section 9.2). There are no foreign keys from this project's tables to the shared schemas, so subject and medium codes are checked by the API.

### 6.2 Tables in the PAL schema

| Table | Key | Purpose |
|---|---|---|
| `pal_academic_year_master` | `academic_year_code` (unique) | Academic years, seeded from `ACADEMIC_YEARS` |
| `pal_platform_medium_master` | `platform_medium_code` | Platform medium codes: 1 = Mobile, 2 = Web, 3 = Both. Created by a migration. |
| `pal_program_master` | `pal_program_id` (unique); unique on year + state + name | Registered programmes. `pal_platform_medium` stores the name and references the master above. Medium codes are stored in the `pal_medium_of_instructions` text array. |
| `pal_program_grade` | programme + grade | Grades a programme covers |
| `pal_program_subject` | programme + subject | Subject codes a programme covers |
| `pal_enrolment_submission` | `submission_reference` (unique) | Metadata of the latest enrolment submission |
| `pal_enrolment_reference` | `submission_reference` | Reserves a reference for one programme when the job is queued |
| `pal_teacher_enrolment` | programme + UDISE code | Current teacher counts per school |
| `pal_student_enrolment` | programme + UDISE + grade + subject + gender | Current student counts |
| `pal_assessment_fact` | programme + UDISE + grade + subject + gender | Current assessment values |

Other points:
- Enrolment and assessment tables hold the **current** values per key. A new submission replaces matching rows. It does not add to them and keeps no history.
- Each teacher or student row points to the most recent enrolment submission that supplied it.
- `gender` is limited to `Male`, `Female`, `Transgender` by a database check.
- Nullable columns: `teacher_training_enrolled`, `teacher_training_trained`, and in `pal_assessment_fact` every value column (the API still requires `time_usage_minutes`; its column stays nullable for rows saved before that rule) (counts, scores, `learning_improvement_percentage`, minutes, dates).
- Two legacy tables may exist in older databases (`pal_assessment_submission`, `pal_legacy_baseline_adoption`). The current code does not use them.

The relationship diagram is in [`database-relationships.md`](./database-relationships.md).

### 6.3 Write rules (upsert)

| Data | Match key | On a match |
|---|---|---|
| Teachers | programme + UDISE | Supplied counts replace the old values |
| Students | programme + UDISE + grade + subject + gender | Count replaced |
| Assessments | programme + UDISE + grade + subject + gender | Every value is replaced; a value left out is saved as `NULL` |

- Keys not in the request are left unchanged.
- Rows are written in groups of 500 per statement.
- Reusing an enrolment `submission_reference` for the same programme updates its metadata. Using it for a different programme returns 409.

### 6.4 Migrations

Migrations are TypeORM classes in `src/database/migrations`, tracked in `rvsk_adaptive_learning.pal_migrations`. `DB_SYNCHRONIZE` must stay `false`.

| Migration | What it does |
|---|---|
| `1796500000000-CreatePalSchema` | Creates the PAL tables. Adopts a known legacy schema when it finds one. |
| `1796600000000-CreatePalMasters` | Created the PAL copies of the medium and subject masters (replaced by the next migration) and `pal_enrolment_reference` |
| `1796700000000-UseSharedMasters` | Drops `pal_medium_master`, `pal_subject_master` and the foreign keys to them. Codes are now read from `rvsk_masters`. |
| `1796800000000-TransgenderGender` | Widens `gender` to `varchar(20)`, converts `Other` to `Transgender`, and limits the column to the three allowed values |
| `1796900000000-PrePostAssessedCounts` | Renames `assessed_student_count` to `pre_assessed_student_count` and adds `post_assessed_student_count` |
| `1797000000000-OptionalTeacherAndAssessmentFields` | Allows empty values for the optional teacher and assessment columns and rewrites the teacher order check |
| `1797100000000-PlatformMediumMaster` | Creates `pal_platform_medium_master` (1 Mobile, 2 Web, 3 Both), converts existing free-text values to `Mobile`, `Web` or `Both`, and adds the foreign key. It stops with the list of values it cannot convert. |

Notes:
- Back up the database before running migrations. Reverting a migration can lose data (for example, reverting `PrePostAssessedCounts` discards every `post_assessed_student_count`).
- `OptionalTeacherAndAssessmentFields` refuses to revert while any row has an empty value in those columns.
- No migration creates `rvsk_masters` or `pgboss`.

---

## 7. Background ingestion

Enrolment and assessment use the same mechanism, implemented in `src/ingestion/ingestion.service.ts`.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant DB as PostgreSQL
    participant W as Worker (1 of 4)
    C->>A: POST /pal/enrolment (JSON)
    A->>DB: BEGIN
    A->>DB: Validate whole request (read only)
    A->>DB: Reserve submission_reference (enrolment only)
    A->>DB: Insert job into pgboss.job
    A->>DB: COMMIT
    A-->>C: 202 { job_id }
    W->>DB: Fetch job
    loop each chunk of SCHOOLS_PER_BATCH schools
        W->>DB: BEGIN, validate again, upsert rows, COMMIT
    end
    W->>DB: Mark job completed
    C->>A: GET /pal/submissions/{job_id}
    A->>DB: Read pgboss.job / pgboss.archive
    A-->>C: status
```

**Submit (synchronous).** The service validates the entire request inside a transaction, reserves the enrolment reference, and inserts the job into the queue in the same transaction. If any step fails, nothing is queued and the reference is not reserved. A `202` therefore means the job is safely queued. It does not mean the data is saved.

**Processing (background).**
- Four workers run inside the API process. Each takes one job at a time, so up to four submissions are processed together.
- A worker splits the job's `schools` list into chunks of `SCHOOLS_PER_BATCH` (default 25). Each chunk is validated again and written in its own transaction.
- The programme row is locked (`SELECT ... FOR UPDATE`) while a chunk is written. This keeps single chunks apart, but not whole submissions.

**Failure and retry.** A job is retried up to 2 times, 10 seconds apart. A retry starts again from the first chunk. This is safe because rows are replaced, not added.

**Retention.** Settings are `retentionDays: 7` and `deleteAfterDays: 7`. Completed and failed jobs are archived after about 12 hours (the pg-boss default) and deleted about 7 days later. After deletion the status endpoint returns 404. Queue rows contain the full request, so protect database access and backups.

**Guarantees and limits to know about.**
- A later chunk can fail after earlier chunks were saved. A `failed` job can therefore be partly applied.
- Overlapping jobs for the same programme can finish out of order. The last write wins.
- Data can change between the request and processing, so a job can fail on re-validation.
- The queue schema is shared and is maintained by pg-boss itself. On start, pg-boss 9 creates it if it is missing and upgrades it if its version is older than 20. It does nothing when the version is current.
- pg-boss gives a job a default run time limit of 15 minutes (`expirein`), and this project does not change it. Very large submissions that take longer than that might be expired and retried. Check the time of your largest submission (for example the 10 MB sample files) on the target environment.

---

## 8. Configuration

All settings come from environment variables (`.env` locally, not committed). `src/config/environment.ts` checks them at startup and the app stops with a clear message if a value is invalid.

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | `AUTH_ENABLED=false` is allowed only with `test` |
| `PORT` | `3000` | Positive integer |
| `API_PREFIX` | `api/v1` | Slash-separated segments of letters, digits, `_` or `-` |
| `DB_HOST`, `DB_PORT` | `localhost`, `5432` | |
| `DB_DATABASE` | `rvsk_adaptive_learning` | |
| `DB_USERNAME`, `DB_PASSWORD` | none | Required |
| `DB_SCHEMA` | `rvsk_adaptive_learning` | Dedicated schema. `public` is rejected. |
| `DB_POOL_SIZE` | `10` | Positive integer |
| `DB_SYNCHRONIZE` | `false` | Must stay `false` |
| `DB_LOGGING` | `false` | Logs SQL when `true` |
| `MASTER_SCHEMA` | `rvsk_masters` | Schema holding `medium_master` and `subject_master` |
| `PGBOSS_SCHEMA` | `pgboss` | Shared queue schema |
| `SCHOOLS_PER_BATCH` | `25` | Schools per worker transaction. Positive integer. Restart the app after changing it. |
| `AUTH_ENABLED` | `true` | |
| `AUTH_BASE_URL` | none | Required when authentication is enabled |
| `ASSESSMENT_SCORE_MIN`, `ASSESSMENT_SCORE_MAX` | none | Set both or neither. Needed before assessments can be submitted. |
| `LOG_TO_FILE`, `LOG_DIR` | `false`, `logs` | See section 10 |
| `ACADEMIC_YEARS` | none | `code:name` list, for example `2026-27:2026-27,2027-28:2027-28`. Required by `migration:run` and `db:seed`. |

A complete example is in `.env.example`.

---

## 9. Setup and operations

### 9.1 Commands

| Command | Purpose |
|---|---|
| `npm install` | Install packages (`npm ci` on servers) |
| `npm run start:dev` | Run with file watching |
| `npm run build` then `npm run start:prod` | Compile to `dist/` and run it |
| `npm run migration:run` | Apply pending migrations, then seed academic years |
| `npm run migration:show` / `migration:revert` | List migrations / revert the latest one |
| `npm run db:seed` | Upsert `ACADEMIC_YEARS` only |
| `npm test`, `npm run test:cov` | Unit tests, with coverage |
| `npm run test:e2e` | End-to-end tests (section 11) |
| `npm run lint`, `npm run format` | ESLint, Prettier |

### 9.2 Local setup

1. Install Node.js 20+ and PostgreSQL 14+. Create the database `rvsk_adaptive_learning`.
2. `npm install`, then copy `.env.example` to `.env` and fill in the database user and password, `AUTH_BASE_URL`, the assessment score range and `ACADEMIC_YEARS`.
3. Create the PAL schema: `CREATE SCHEMA IF NOT EXISTS rvsk_adaptive_learning;`
4. Create the shared masters. Dev and production already have `rvsk_masters`, so take a dump of `medium_master` and `subject_master` from there (they are plain tables: `medium_code`, `medium_name`, `is_active`, `created_at`, `updated_at`, and the same with `subject_` for subjects). These dump files are not kept in the repository. Load them into the local database:
   ```powershell
   psql -d rvsk_adaptive_learning -c "CREATE SCHEMA IF NOT EXISTS rvsk_masters;"
   psql -d rvsk_adaptive_learning -1 -f medium_master.sql
   psql -d rvsk_adaptive_learning -1 -f subject_master.sql
   ```
5. The `pgboss` schema is created by pg-boss the first time the app starts. To create it up front, run `PgBoss.getConstructionPlans('pgboss')` from pg-boss 9 against the database. A table-design export of the pgboss tables will not run as plain SQL if it shows the `state` column as type `UNKNOWN`, so use the pg-boss command instead.
6. `npm run migration:run`, then `npm run start:dev`.
7. Open `http://localhost:3000/api-docs` and call `/api/v1/health`.

### 9.3 Deploying to dev or production

The process manager (PM2) runs the compiled code in `dist/`. Pulling new code does nothing until it is rebuilt and restarted.

1. `git pull`, and check the commit with `git log --oneline -1`.
2. `npm ci`.
3. Compare the server's `.env` with `.env.example` and add any new variables.
4. Check that no ingestion jobs are pending (`created`, `retry`, `active` in `pgboss.job` for queue `pal-ingestion`). Jobs that were queued before a change to the request format can fail afterwards.
5. Back up the database, then `npm run migration:run`.
6. `npm run build`, then `pm2 restart <app name>`.
7. Check `/api/v1/health`.

The database user needs `USAGE` on `rvsk_masters` with `SELECT` on `medium_master` and `subject_master`, read and write access on `pgboss`, and full access on the PAL schema.

Put any reverse proxy or gateway limits at or above 200 MiB for the two ingestion routes, with matching timeouts. A request body is held in memory while it is validated, so size the server's memory and the database for it.

---

## 10. Logging

Logging uses the NestJS logger. With `LOG_TO_FILE=true` (and `LOG_DIR`, default `logs`) the app also writes one JSON object per line:

- `logs/app.log`: all log levels.
- `logs/error.log`: errors and fatal messages only.

Each line has `timestamp`, `level`, `message` and `details`. Log files are ignored by git. The application does not log request bodies or tokens. The one exception is `DB_LOGGING=true`, which logs every SQL statement with its parameters, so keep it off outside local debugging. The real cause of any 5xx response is in these logs, because the API response hides it.

---

## 11. Testing

| Type | Command | Notes |
|---|---|---|
| Unit | `npm test` | Next to the source as `*.spec.ts`. They need no database. Coverage threshold is 80% for branches, functions, lines and statements (`npm run test:cov`). |
| End-to-end | `npm run test:e2e` | Files in `test/`. They need a **dedicated test database** and are skipped unless `TEST_DB_DATABASE` ends in `_test`. Also set `TEST_DB_USERNAME` and `TEST_DB_PASSWORD` (`TEST_DB_HOST` and `TEST_DB_PORT` are optional). |

The end-to-end tests create throwaway schemas for the PAL tables, the queue (`pgboss_<uuid>`) and the masters (`masters_<uuid>`), and drop them afterwards. They cover the full flow, the queue, the 200 MiB body limit, and the migrations including the legacy-schema upgrade.

Postman: import `docs/rvsk-adaptive-learning.postman_collection.json` and set `baseUrl`, `apiPrefix`, `bearerToken`, `stateCode`, `academicYear`, `mediumCode`, `mediumCode2`, `subjectCode` and `subjectCode2`. The collection saves `palProgramId` and the job IDs for the later requests. Its default `stateCode` is `07`, so change it to your token's state. To send a large file, set the request body to **binary**, choose a sample file and keep the `Content-Type: application/json` header. The sample files use fixed values for programme `PAL2026-009` and state `01`; change `pal_program_id` and `state_code` in the file to match your programme.

---

## 12. Design decisions and known limits

| Topic | Decision or limit |
|---|---|
| Accept first, save later | A `202` means the job is queued. Clients must poll the status endpoint. |
| Partial saves | A failed job can be partly saved because each chunk commits on its own. |
| Ordering | Overlapping jobs for the same programme are not ordered. The last write wins. |
| History | Only the current values are kept. There is no history of earlier submissions' values. |
| Shared schemas | `rvsk_masters` and `pgboss` are not created by migrations. Their layouts must stay compatible with this code (pg-boss 9, queue schema version 20). |
| Master codes | Checked at programme registration only. After that, enrolment and assessment trust the programme's covered subjects. |
| School validation | UDISE codes are checked for format only. There is no school master. |
| Queue time limit | The pg-boss default run time limit of 15 minutes applies to a job (section 7). |
| Data cleanup | Old queue jobs are removed by pg-boss. The PAL tables have no cleanup or archive. |
| Authentication | Every protected request calls the auth service, so its availability and speed affect this API. |
