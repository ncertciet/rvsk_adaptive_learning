# RVSK Adaptive Learning (PAL) Backend — Implementation Tasks

> Historical plan: statements below prohibiting queues or requiring synchronous all-or-nothing ingestion and assessment enrolment eligibility are superseded. See the [README](../README.md) and [validation and flow guide](../docs/validation-and-flow.md) for current behavior.

Use the requirements in [requirements.md](./requirements.md) as the source of truth. Keep the three API request contracts and their nesting unchanged. Complete tasks in dependency order; do not add asynchronous ingestion, queues, or partial-success behavior.

## Phase 1 — Workspace inspection and application foundation

- [ ] Inspect the workspace, existing dependencies, conventions, and available school/master data; preserve existing functionality.
- [ ] Check Node.js/npm versions and initialize a NestJS TypeScript app only if needed.
- [ ] Set up modular app structure for configuration, database, academic year, programme, enrolment, and assessment.
- [ ] Add environment-based configuration with `ConfigModule`; create `.env.example` with placeholders and ensure `.env` is ignored.
- [ ] Configure PostgreSQL TypeORM connection and pooling; keep schema synchronization disabled.
- [ ] Add global nested validation pipe and common response/error handling.
- [ ] Decide and document the configurable authentication/authorization setup.

**Exit criteria:** application starts with configuration from environment; no credentials are committed or logged; no queue/worker dependency exists.

## Phase 2 — Schema, entities, migrations, and seed

- [ ] Confirm unresolved business decisions that affect schema/validation (see requirements).
- [ ] Define academic-year master entity, unique code, dates, active state, and timestamps.
- [ ] Define PAL programme master with an instructional-medium array column and child entities for grades and subjects.
- [ ] Define enrolment submission, teacher-enrolment, and student-enrolment entities.
- [ ] Define a single assessment-fact entity with a programme-scoped unique key and no submission reference.
- [ ] Add foreign keys, indexes, and uniqueness constraints, including business identifiers, submission references, and fact-level compound keys.
- [ ] Ensure a programme may have many submissions and an academic year may have many programmes.
- [ ] Create TypeORM migrations for all tables and a repeatable academic-year seed mechanism.
- [ ] Verify migration configuration works without `synchronize: true`.

**Exit criteria:** migrations establish the complete relational model; seed mechanism can populate academic-year data without duplicating codes.

## Phase 3 — API-1: programme registration

- [ ] Create request/response DTOs using the exact API-1 field names and JSON structure.
- [ ] Add `POST /api/v1/pal/programs` controller and Swagger documentation with the supplied example.
- [ ] Validate required fields and resolve active academic year by `academic_year` code.
- [ ] Define the programme duplicate/business key based on business confirmation; do not use academic year alone.
- [ ] Generate a unique, concurrency-safe `pal_program_id`; never accept it from the request.
- [ ] Persist programme including its medium array and grade/subject children in a single transaction.
- [ ] Return the generated programme ID in the specified success response.
- [ ] Add unit/integration coverage for successful registration, missing/inactive year, same-year multiple programmes, child persistence, and duplicate behavior.

**Exit criteria:** registration is atomic, returns its generated ID, and supports multiple programmes in one academic year.

## Phase 4 — API-2: enrolment ingestion

- [ ] Create nested DTOs matching the exact API-2 request shape.
- [ ] Add `POST /api/v1/pal/enrolment` controller and complete Swagger examples/responses.
- [ ] Validate programme, state, school/UDISE source, programme grades/subjects, gender, and non-negative integer counts.
- [ ] Enforce teacher count ordering: trained ≤ training-enrolled ≤ total PAL-enrolled teachers.
- [ ] Implement submission-reference idempotency/conflict behavior from the confirmed rule, backed by a database uniqueness constraint.
- [ ] Save submission metadata and upsert teacher rows by programme/school and student rows by programme/school/grade/subject/gender in one transaction.
- [ ] Retain omitted keys, replace matching counts, and insert new keys; allow reference reuse only within the same programme.
- [ ] Retain submission metadata and latest source links rather than immutable enrolment snapshots; migrate existing duplicate facts to their latest values.
- [ ] Report separate inserted/updated counts from persisted operations; never return partial success.
- [ ] Add tests for one/multiple schools, nested data, repeat submissions, invalid programme/state/school/grade/subject/gender/counts, duplicate references, and full rollback.

**Exit criteria:** a valid multi-school request commits all records together; any invalid record leaves no partial submission.

## Phase 5 — API-3: assessment ingestion

- [ ] Create nested DTOs matching the exact API-3 envelope and hierarchy, including all assessment fields and no cycle/frequency field.
- [ ] Add `POST /api/v1/pal/assessment` controller and complete Swagger examples/responses.
- [ ] Validate programme, state, school/UDISE source, programme grade/subject, gender, numeric fields, non-negative counts/time, and valid dates.
- [ ] Configure score-range and precision validation from confirmed scoring rules; do not assume a maximum of 100.
- [ ] Allow empty scores, usage minutes, and dates as NULL, clearing existing values on updates; validate supplied values and require post-assessment date ≥ pre-assessment date when both are present. Accept the supplied learning-improvement percentage without silently recalculating it.
- [ ] Match assessment eligibility against merged current programme/school/grade/subject/gender enrolment, including omitted keys from older requests.
- [ ] Match assessment facts by programme, school, grade, subject, and gender, without submission references.
- [ ] Persist assessment facts transactionally without a submission header or reference; update matching programme-scoped facts and retain omitted keys.
- [ ] Report inserted and updated assessment counts; do not return partial success.
- [ ] Add tests for multi-school/nested ingestion, repeat submissions, enrolment matching/count limits, invalid programme/state/school/grade/subject/gender/score/improvement/time/date, rejection of obsolete references, and full rollback.

**Exit criteria:** a valid assessment submission commits as a complete unit and merges into current assessment facts.

## Phase 6 — API standards, security, and documentation

- [ ] Confirm global validation settings: whitelist, forbid non-whitelisted fields, and transform.
- [ ] Standardize success and error formats and map validation/not-found/conflict/unexpected errors to the required HTTP statuses.
- [ ] Ensure no SQL, stack traces, secrets, or internal database messages are exposed.
- [ ] Add request logging without sensitive configuration or inappropriate personal data.
- [ ] Configure Swagger at `/api-docs`; document all endpoint methods, paths, headers, nested examples, responses, statuses, and validation rules.
- [ ] Document authentication/authorization configuration and required headers.
- [ ] Add README sections for database setup, environment, migrations, seed, application startup, Swagger, and tests.

**Exit criteria:** API behavior and documentation are consistent, and all three examples match the external contracts.

## Phase 7 — Verification and handoff

- [ ] Configure isolated test database settings and verify tests cannot target development data.
- [ ] Run focused unit and integration tests for the three APIs.
- [ ] Run migrations and academic-year seed in the intended environment.
- [ ] Run lint, type-check/build, and the complete test suite.
- [ ] Verify all APIs with the supplied JSON contracts and expected response shapes.
- [ ] Verify multiple programmes per academic year, multiple submissions per programme, multi-school ingestion, idempotency, transaction rollback, and current-value retention.
- [ ] Confirm no queue, worker, scheduled ingestion, or fire-and-forget processing was introduced.
- [ ] Record remaining business assumptions and provide endpoint details, table/relationship summary, setup/run/migration/test commands, and Swagger URL.

**Definition of done:** the application builds; migrations and seed run; all three APIs work synchronously and transactionally; tests pass against an isolated database; documentation and outstanding assumptions are provided.
