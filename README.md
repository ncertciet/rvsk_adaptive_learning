# RVSK Adaptive Learning API

NestJS and PostgreSQL backend for PAL programme registration, synchronous student/teacher enrolment ingestion, and synchronous student assessment ingestion.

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

Set `DB_SCHEMA=rvsk_adaptive_learning` in `.env`. The database user needs `USAGE` and `CREATE` privileges on this schema. All PAL tables, indexes, sequences, and migration history (`pal_migrations`) belong here; `public` is rejected as `DB_SCHEMA`. Migration SQL explicitly qualifies database objects rather than relying on `search_path`.

For a new installation, set `ACADEMIC_YEARS` as described above, then run:

```powershell
npm run migration:run
```

This creates the final PAL schema and then upserts the configured academic years. Seeding runs separately after the migration commits: if seeding fails, correct the configuration and rerun `migration:run`. The command fails when `ACADEMIC_YEARS` is missing or invalid. `npm run db:seed` can also be used independently to upsert the configured years.

**Fresh installations only:** the consolidated migration replaces the previous migration history and does not upgrade existing PAL databases, including installations in `public`. Back up existing data and arrange a separate data migration before switching; do not run this baseline against an existing PAL schema.

`npm run migration:revert` drops all PAL business tables, their data, and the programme ID sequence. Back up the database first.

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
The importable [Postman collection](./docs/rvsk-adaptive-learning.postman_collection.json) includes the health and PAL requests. Set `baseUrl` to the server origin, `apiPrefix` to the configured `API_PREFIX`, and `bearerToken` before using the PAL requests.

## API endpoints

With the default prefix, endpoints are under `/api/v1`; replace it below with the configured `API_PREFIX` when different. PAL requests use JSON and must match the request contracts in [specs/requirements.md](./specs/requirements.md). The three PAL routes require an active external-authenticated user Bearer token.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/health` | Public API and database connectivity check. Returns HTTP 200 when both components are `up`, or HTTP 503 with overall and database status `down` if the database check fails. Responses include a UTC ISO timestamp. Does not check external services. |
| POST | `/api/v1/pal/programs` | Register a PAL programme and generate its `pal_program_id`. |
| POST | `/api/v1/pal/enrolment` | Insert or update school-level teacher data and student grade/subject/gender counts. |
| POST | `/api/v1/pal/assessment` | Store a pre/post assessment submission by school, grade, subject, and gender. |

Ingestion is synchronous and transactional. All rows are validated before persistence; a failed write rolls back the complete request. Enrolment and assessment merge current values.

### Enrolment update-or-insert rules

- Teachers match by `pal_program_id + udise_code`.
- Students match by `pal_program_id + udise_code + grade + subject + gender`.
- Matching rows have their supplied counts **replaced**, not added. New subjects or other new keys insert new rows (grades and subjects must still be covered by the programme).
- Omitted schools, grades, subjects, and genders remain unchanged.
- Reusing an enrolment `submission_reference` updates its metadata for the same programme; reuse for a different programme returns `409`. A new reference also merges into the same programme-level rows.
- Each fact points to its most recent source submission; submission metadata is retained, not immutable historical snapshots of enrolment values.
- HTTP `201` remains the success status for enrolment inserts and updates. Responses distinguish `total_teacher_records_inserted`, `total_teacher_records_updated`, `total_student_records_inserted`, and `total_student_records_updated`, using database-returned affected rows and pre-existing matching keys.
- Programme-level database locks serialize concurrent enrolment and assessment writes and keep assessment eligibility reads consistent.

### Assessment update-or-insert rules

- Assessments match by `pal_program_id + udise_code + grade + subject + gender`. The programme determines the academic year.
- Matching rows replace the supplied values; new keys are inserted and omitted keys remain unchanged.
- Assessment requests and responses have no `submission_reference`. Facts are matched only by programme, school, grade, subject, and gender.
- There is no separate submission table or metadata history. Request school counts are calculated for the response, not stored.
- HTTP `201` remains the success status. The response distinguishes `total_assessment_records_inserted` and `total_assessment_records_updated`.
- `pre_assessment_score`, `post_assessment_score`, `time_usage_minutes`, `pre_assessment_date`, and `post_assessment_date` may be omitted, `null`, or blank strings (including whitespace). They are saved as `NULL`, clearing previous values on matching rows. Supplied scores still require numeric values within the configured range, usage must be a non-negative integer, and dates must be valid `YYYY-MM-DD` strings. Date order is checked only when both dates are present. Other fields remain required.

## Database contents

See the [database relationship diagram](./docs/database-relationships.md) for foreign keys, cardinalities, and composite unique keys.

- `pal_academic_year_master` → `pal_program_master` (one-to-many)
- `pal_program_master` stores mediums in `pal_medium_of_instructions` (`text[]`), with one-to-many relationships to grades, subjects, enrolment submissions, current teacher and student enrolments, and assessment facts.
- `pal_enrolment_submission` → teacher enrolments and student enrolments (one-to-many)
- `pal_assessment_fact` stores one current record per programme, school, grade, subject, and gender.

The generated programme ID uses the `PAL<year>-<sequence>` format. A programme registration is considered duplicate when `(academic year, state code, programme name)` already exists. This key is enforced by PostgreSQL.

## Validation and currently selected business rules

Some inputs were left for programme/business confirmation in the specifications. The implementation uses these explicit defaults:

- UDISE validation checks the sample-compatible 11-digit format; no school master was present in the workspace.
- Assessment eligibility uses merged current enrolment for the programme, including keys omitted from the latest request; assessed counts may not exceed the current matching school/grade/subject/gender count. Existing assessment values are not rewritten when enrolment changes.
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

The E2E suite only runs when `TEST_DB_DATABASE` ends with `_test`. Set `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USERNAME`, and `TEST_DB_PASSWORD` to a database created solely for tests. `TEST_DB_SCHEMA` defaults to `rvsk_adaptive_learning` and must not be `public`. The suite creates that schema if needed, applies migrations and deletes its own generated programme/submission records; it never drops the database.

