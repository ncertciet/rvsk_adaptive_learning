# RVSK Adaptive Learning API

NestJS and PostgreSQL backend for PAL programme registration and asynchronously batched student/teacher enrolment and assessment ingestion.

## Requirements

- Node.js 20+
- PostgreSQL 14+
- npm

## Install and configure

```powershell
npm install
Copy-Item .env.example .env
```

Set PostgreSQL credentials in `.env`. Never commit `.env`. `DB_SYNCHRONIZE` must remain `false`; schema changes are applied using migrations.

Set `LOG_TO_FILE=true` and `LOG_DIR=logs` to write application logs to the root `logs` folder. `app.log` records all NestJS application log levels; `error.log` records errors and fatal errors. HTTP 4xx responses are warnings in `app.log`; HTTP 5xx and unexpected exceptions are written to both files with stack details, while API responses continue to hide internal details. Generated log files are git-ignored.

`PORT`, `DB_PORT`, and `DB_POOL_SIZE` are converted from environment strings and validated as positive integers (defaults: `3000`, `5432`, and `10`).

Set `API_PREFIX=api/v1` in `.env` to configure the prefix for all API routes. It defaults to `api/v1`; use non-empty slash-separated segments containing letters, digits, underscores, or hyphens, without leading or trailing slashes. Swagger remains at `/api-docs`.

Set `AUTH_BASE_URL` to the external authentication service base URL. Authentication is enabled by default. Every PAL API request must include `Authorization: Bearer <token>`; the API validates that token by calling `GET {AUTH_BASE_URL}/auth/me` with the same Bearer token and a 10-second timeout. JWTs are not decoded locally.

For all three PAL APIs, the request body's `state_code` must match the authenticated user's two-digit state code. For example, a token with `state_id: 1` can submit only `state_code: "01"`. A mismatch returns HTTP `403 Forbidden` before any business data is written, with no role-based exception. State `00` is not a wildcard.

Authentication may be disabled only for tests by setting `AUTH_ENABLED=false` and `NODE_ENV=test`; test requests then receive a clearly identified test identity. Do not disable it in development or production.

Before calling the assessment API, set both `ASSESSMENT_SCORE_MIN` and `ASSESSMENT_SCORE_MAX` to the applicable programme score range. The service deliberately has no assumed default score range.

For example, set academic years to seed in `.env` as comma-separated `code:name` entries:

```dotenv
ACADEMIC_YEARS=2026-27:2026-27,2027-28:2027-28
```

## Database setup

Create the PostgreSQL database named `rvsk_adaptive_learning` and its dedicated schema (using your database administrator or SQL client):

```sql
CREATE SCHEMA IF NOT EXISTS rvsk_adaptive_learning;
```

Set `DB_SCHEMA=rvsk_adaptive_learning` in `.env`. The database user needs `USAGE` and `CREATE` privileges on this schema. PAL tables, indexes, sequences, and migration history (`pal_migrations`) belong here; `public` is rejected as `DB_SCHEMA`. Migration SQL explicitly qualifies database objects rather than relying on `search_path`.

pg-boss uses the shared queue schema named by `PGBOSS_SCHEMA` (default `pgboss`), which is also used by the accreditation service. It is pg-boss 9 (queue schema version 20) and is not created by this project's migrations. In dev and production the schema already exists. For a local database, create it once with `PgBoss.getConstructionPlans('pgboss')` (see `docs/pgboss.sql`); the service also creates it on first start if the user may create schemas. The service account needs read/write access to it. Queue jobs contain the submitted payload; protect access and backups accordingly.

For a new installation, set `ACADEMIC_YEARS` as described above, then run:

```powershell
npm run migration:run
```

This applies all PAL migrations and then upserts the configured academic years. Seeding runs separately after migrations commit: if seeding fails, correct the configuration and rerun `migration:run`. The command fails when `ACADEMIC_YEARS` is missing or invalid. `npm run db:seed` can also be used independently to upsert the configured years.

Medium and subject codes come from the shared master schema named by `MASTER_SCHEMA` (default `rvsk_masters`): `rvsk_masters.medium_master` and `rvsk_masters.subject_master`. That schema is owned outside this project, already exists in dev and production, and is not created by these migrations. Programme registration accepts only codes that exist there with `is_active = true`. The service account needs `USAGE` on the schema and `SELECT` on both tables. For a local database, create it once from the dumps in `docs`:

```powershell
psql -d rvsk_adaptive_learning -c "CREATE SCHEMA IF NOT EXISTS rvsk_masters;"
psql -d rvsk_adaptive_learning -1 -f docs/medium_master.sql
psql -d rvsk_adaptive_learning -1 -f docs/subject_master.sql
```

For existing databases, back up and stop writers before running migrations. The upgrade supports the consolidated baseline and the legacy history ending in `ProgrammeMediumArray1796100000000` when all four expected migrations and the legacy assessment layout are present in the configured schema. Legacy assessment submissions and their existing fact links are retained; new assessments no longer require a submission. Other histories and databases in `public` require a separately planned data migration. When upgrading that legacy history, existing medium and subject names are first given deterministic `LEGACY-M-<md5>` and `LEGACY-S-<md5>` codes; existing records are converted to those codes. `UseSharedMasters1796700000000` then drops `pal_medium_master`, `pal_subject_master` and the subject foreign keys, so make sure the codes used by existing programmes exist in `rvsk_masters` and update client mappings before restarting.

Back up before `npm run migration:revert`: it reverts the latest migration, not necessarily the whole schema. Reverting the masters migration restores names and drops the masters and reference reservations; stop workers and drain pending jobs first. Reverting a fresh-install baseline drops the PAL business tables and data; reverting an adopted legacy baseline is blocked. Queue schemas are separate and are not removed by these migrations.

## Start the application

```powershell
npm run start:dev
```

Production build and start:

```powershell
npm run build
npm run start:prod
```

Swagger is available at [http://localhost:3000/api-docs](http://localhost:3000/api-docs).
The PAL endpoint documentation and examples are maintained in [pal.swagger.ts](./src/swagger/pal.swagger.ts).
The importable [Postman collection](./docs/rvsk-adaptive-learning.postman_collection.json) includes the health and PAL requests. Configure `baseUrl`, `apiPrefix`, `bearerToken`, `stateCode`, `academicYear`, and the master-code variables before use.

## API endpoints

With the default prefix, endpoints are under `/api/v1`; replace it below with the configured `API_PREFIX` when different. PAL requests use JSON; see Swagger and the [validation and flow guide](./docs/validation-and-flow.md) for current contracts. PAL routes require an active external-authenticated user Bearer token.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/health` | Public API and database connectivity check. Returns HTTP 200 when both components are `up`, or HTTP 503 with overall and database status `down` if the database check fails. Responses include a UTC ISO timestamp. Does not check external services. |
| POST | `/api/v1/pal/programs` | Register a PAL programme and generate its `pal_program_id`. |
| POST | `/api/v1/pal/enrolment` | Validate and submit school-level teacher and student enrolments. |
| POST | `/api/v1/pal/assessment` | Validate and submit assessments by school, grade, subject, and gender. |
| GET | `/api/v1/pal/submissions/:jobId` | Get a submission's state for the authenticated user's state. |

Both ingestion endpoints validate the entire request synchronously and return HTTP `202` with `{"status":"submitted","job_id":"..."}` only after the job is durably queued. This is not confirmation of data persistence. Poll the status endpoint for `completed` or `failed`; it returns `404` for unknown jobs or jobs belonging to another state. Failures expose `INGESTION_FAILED` without internal details. An unprocessed archived job reports `expired` and `INGESTION_EXPIRED`. Invalid data is rejected synchronously.

Enrolment and assessment accept JSON request bodies up to **200 MiB** (209,715,200 bytes); larger bodies return HTTP `413`. Configure any reverse proxy or gateway with at least the same limit and appropriate timeouts. Large requests require sufficient application and database memory: the full request is validated and stored in the queue before workers process school batches.

Four pg-boss workers process jobs in transactions of up to `SCHOOLS_PER_BATCH` schools (default 25), with two retries and a 10-second retry delay. A later batch can fail after earlier batches commit; retries can reapply earlier batches. Programme locks serialize individual batch writes, not entire submissions: overlapping jobs can finish out of submission order, and the last database write wins. Data can change after initial validation, so background revalidation can fail. Completed/failed jobs are archived after approximately 12 hours and deleted approximately seven days after archival; unprocessed jobs can expire after seven days. Status and payload are no longer available once deleted.

### Enrolment update-or-insert rules

- Teachers match by `pal_program_id + udise_code`.
- Students match by `pal_program_id + udise_code + grade + subject + gender`.
- Matching rows have their supplied counts **replaced**, not added. New subjects or other new keys insert new rows (grades and subjects must still be covered by the programme).
- Omitted schools, grades, subjects, and genders remain unchanged.
- Reusing an enrolment `submission_reference` updates its metadata for the same programme; reuse for a different programme returns `409`. A new reference also merges into the same programme-level rows.
- Each fact points to its most recent source submission; submission metadata is retained, not immutable historical snapshots of enrolment values.
- Reference ownership is reserved when the job is queued, including while it is pending or has failed.

### Assessment update-or-insert rules

- Assessments match by `pal_program_id + udise_code + grade + subject + gender`. The programme determines the academic year.
- Matching rows replace the supplied values; new keys are inserted and omitted keys remain unchanged.
- Assessment requests and responses have no `submission_reference`. Facts are matched only by programme, school, grade, subject, and gender.
- There is no separate assessment submission table or metadata history.
- In each `gender_assessment` entry `gender` and `time_usage_minutes` are required (`time_usage_minutes` is a whole number of 0 or more; missing, `null` or blank returns `time_usage_minutes is mandatory`). `pre_assessed_student_count`, `post_assessed_student_count`, `pre_assessment_score`, `post_assessment_score`, `learning_improvement_percentage`, `pre_assessment_date`, and `post_assessment_date` may be omitted, `null`, or blank strings (including whitespace). They are saved as `NULL`, clearing previous values on matching rows. Supplied counts and usage must be non-negative integers, scores and the improvement percentage must be numbers (scores within the configured range), and dates must be valid `YYYY-MM-DD` strings. Date order is checked only when both dates are present.
- In programme registration `pal_platform_medium` is a code: `1` (Mobile), `2` (Web) or `3` (Both). The API converts it to the name using `pal_platform_medium_master` and saves the name on the programme; any other value is rejected. The table is created by a migration.
- In enrolment `teacher_enrolment`, only `total_pal_enrolled_teachers` is required. `teacher_training_enrolled` and `teacher_training_trained` may be omitted, `null`, or blank; they are saved as `NULL`, clearing previous values for that school. The order `trained <= enrolled <= total` is checked for the values supplied (if only `teacher_training_trained` is sent, it must not exceed the total).

## Database contents

See the [database relationship diagram](./docs/database-relationships.md) for foreign keys, cardinalities, and composite unique keys.

- `pal_academic_year_master` → `pal_program_master` (one-to-many)
- `rvsk_masters.medium_master` and `rvsk_masters.subject_master` (schema from `MASTER_SCHEMA`) store approved codes and names; this project only reads them. Programme `pal_medium_of_instructions` contains medium codes; `pal_subjects_covered` and enrolment/assessment `subject` fields contain subject codes.
- `pal_program_master` stores medium codes in `pal_medium_of_instructions` (`text[]`), with one-to-many relationships to grades, subjects, enrolment submissions, current teacher and student enrolments, and assessment facts.
- `pal_enrolment_submission` → teacher enrolments and student enrolments (one-to-many)
- `pal_assessment_fact` stores one current record per programme, school, grade, subject, and gender.

The generated programme ID uses the `PAL<year>-<sequence>` format. A programme registration is considered duplicate when `(academic year, state code, programme name)` already exists. This key is enforced by PostgreSQL.

## Validation and currently selected business rules

See the [validation and application flow guide](./docs/validation-and-flow.md) for request rules, HTTP error codes, configuration checks, and database constraints.

Some inputs were left for programme/business confirmation in the specifications. The implementation uses these explicit defaults:

- UDISE validation checks the sample-compatible 11-digit format; no school master was present in the workspace.
- Assessment does not require matching student enrolment and does not compare assessed counts to enrolment counts.
- Assessment scores are checked against the configured min/max. Learning-improvement percentage is stored as supplied and is not recalculated.
- The external `/auth/me` JSON response must contain `response.data.data: { is_active, id, username, state_id, role? }`. An inactive account or upstream 401 is rejected with 401; upstream failures or a contract mismatch return 503. A missing `state_id` is represented as state code `00`, consistent with the existing auth-service implementation.

Confirm these assumptions with the business owner before relying on them for production reporting. Further open questions are listed in the requirements document.

## Tests and verification

```powershell
npm test -- --runInBand
npm run test:e2e -- --runInBand
npm run build
npm run lint
```

The unit suite validates nested request DTOs. End-to-end tests use a separately configured test database; configure `TEST_DB_*` variables before running them. Never point tests at a development or production database.

The E2E suite only runs when `TEST_DB_DATABASE` ends with `_test`. Set `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USERNAME`, and `TEST_DB_PASSWORD` to a database created solely for tests. `TEST_DB_SCHEMA` defaults to `rvsk_adaptive_learning` and must not be `public`. Tests create schemas and queue objects, apply migrations, and clean up their test records or isolated schemas; they never drop the database.

